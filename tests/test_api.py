"""Integration tests for the Phase 2 FastAPI backend and staging-to-ledger approval workflow."""

from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from tests.generate_fixtures import (
    ENCRYPTED_FIXTURE_PASSWORD,
    build_credit_card_statement_bytes,
)


@pytest.fixture
def api_client(tmp_path: Path) -> TestClient:
    db_path = tmp_path / "phase2_api.db"
    application = create_app(db_path=db_path)
    with TestClient(application) as client:
        yield client


def test_health_endpoint(api_client: TestClient) -> None:
    resp = api_client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "phase": "3"}


def test_single_upload_stages_clean_statement_with_exact_decimal_strings(
    api_client: TestClient,
    clean_pdf_path: Path,
) -> None:
    with clean_pdf_path.open("rb") as f:
        resp = api_client.post(
            "/api/statements/upload",
            files={"file": ("clean_statement.pdf", f, "application/pdf")},
        )

    assert resp.status_code == 201
    body = resp.json()
    stmt = body["statement"]
    assert stmt["reconciliation_status"] == "PASSED"
    assert stmt["approval_status"] == "PENDING"
    assert stmt["opening_balance"] == "2500.00"
    assert stmt["closing_balance"] == "6513.40"
    assert stmt["discrepancy"] == "0.00"
    assert isinstance(stmt["opening_balance"], str)
    assert isinstance(stmt["closing_balance"], str)
    assert stmt["opening_balance_minor"] == 250000
    assert len(body["transactions"]) == 10
    assert isinstance(body["transactions"][1]["debit"], str)
    assert body["transactions"][1]["debit"] == "142.85"

    # Strict Staging Gate: approved ledger must still be empty.
    ledger_resp = api_client.get("/api/ledger/transactions")
    assert ledger_resp.status_code == 200
    assert ledger_resp.json()["total_count"] == 0

    # Duplicate upload must return 409 DUPLICATE_STATEMENT.
    with clean_pdf_path.open("rb") as f:
        dup_resp = api_client.post(
            "/api/statements/upload",
            files={"file": ("clean_statement.pdf", f, "application/pdf")},
        )
    assert dup_resp.status_code == 409
    assert dup_resp.json()["error_code"] == "DUPLICATE_STATEMENT"


def test_encrypted_pdf_upload_flow_and_zero_password_leakage(
    api_client: TestClient,
    encrypted_pdf_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    raw = encrypted_pdf_path.read_bytes()

    # 1. No password -> 422 PASSWORD_REQUIRED
    r1 = api_client.post(
        "/api/statements/upload",
        files={"file": ("encrypted_statement.pdf", raw, "application/pdf")},
    )
    assert r1.status_code == 422
    assert r1.json()["error_code"] == "PASSWORD_REQUIRED"

    # 2. Wrong password -> 422 INVALID_PASSWORD (never echoed in response/logs)
    wrong_pw = "wrong_secret_pw_42"
    with caplog.at_level(logging.DEBUG):
        r2 = api_client.post(
            "/api/statements/upload",
            files={"file": ("encrypted_statement.pdf", raw, "application/pdf")},
            data={"password": wrong_pw},
        )
    assert r2.status_code == 422
    assert r2.json()["error_code"] == "INVALID_PASSWORD"
    assert wrong_pw not in r2.text
    assert wrong_pw not in caplog.text

    # 3. Valid password -> 201 STAGED, password never persisted in SQLite or returned
    with caplog.at_level(logging.DEBUG):
        r3 = api_client.post(
            "/api/statements/upload",
            files={"file": ("encrypted_statement.pdf", raw, "application/pdf")},
            data={"password": ENCRYPTED_FIXTURE_PASSWORD},
        )
    assert r3.status_code == 201
    assert r3.json()["statement"]["was_encrypted"] is True
    assert ENCRYPTED_FIXTURE_PASSWORD not in r3.text
    assert ENCRYPTED_FIXTURE_PASSWORD not in caplog.text

    db_bytes = Path(api_client.app.state.db_path).read_bytes()
    assert ENCRYPTED_FIXTURE_PASSWORD.encode("utf-8") not in db_bytes


def test_scanned_pdf_rejected_with_422(
    api_client: TestClient,
    scanned_pdf_path: Path,
) -> None:
    resp = api_client.post(
        "/api/statements/upload",
        files={"file": ("scanned.pdf", scanned_pdf_path.read_bytes(), "application/pdf")},
    )
    assert resp.status_code == 422
    assert resp.json()["error_code"] == "SCANNED_PDF_NOT_SUPPORTED"


def test_batch_upload_handles_mixed_outcomes_and_in_memory_passwords(
    api_client: TestClient,
    clean_pdf_path: Path,
    encrypted_pdf_path: Path,
    scanned_pdf_path: Path,
    fixtures_dir: Path,
) -> None:
    files = [
        ("files", ("clean_statement.pdf", clean_pdf_path.read_bytes(), "application/pdf")),
        ("files", ("encrypted_statement.pdf", encrypted_pdf_path.read_bytes(), "application/pdf")),
        ("files", ("scanned_statement.pdf", scanned_pdf_path.read_bytes(), "application/pdf")),
        ("files", ("cbd_synthetic.pdf", (fixtures_dir / "cbd_synthetic.pdf").read_bytes(), "application/pdf")),
    ]
    resp = api_client.post("/api/statements/upload-batch", files=files)
    assert resp.status_code == 200
    body = resp.json()
    assert body["staged_count"] == 2
    assert body["error_count"] == 2

    statuses = {item["filename"]: item["status"] for item in body["results"]}
    assert statuses["clean_statement.pdf"] == "STAGED"
    assert statuses["cbd_synthetic.pdf"] == "STAGED"
    assert statuses["encrypted_statement.pdf"] == "PASSWORD_REQUIRED"
    assert statuses["scanned_statement.pdf"] == "SCANNED_PDF_NOT_SUPPORTED"

    # Retry batch for the encrypted PDF with in-memory passwords_json + duplicate check
    retry_files = [
        ("files", ("encrypted_statement.pdf", encrypted_pdf_path.read_bytes(), "application/pdf")),
        ("files", ("clean_statement.pdf", clean_pdf_path.read_bytes(), "application/pdf")),
    ]
    retry_resp = api_client.post(
        "/api/statements/upload-batch",
        files=retry_files,
        data={"passwords_json": json.dumps({"encrypted_statement.pdf": ENCRYPTED_FIXTURE_PASSWORD})},
    )
    assert retry_resp.status_code == 200
    retry_statuses = {item["filename"]: item["status"] for item in retry_resp.json()["results"]}
    assert retry_statuses["encrypted_statement.pdf"] == "STAGED"
    assert retry_statuses["clean_statement.pdf"] == "DUPLICATE"


def test_patch_staging_rejects_float_and_revalidates_flagged_statement_to_passed(
    api_client: TestClient,
    fixtures_dir: Path,
) -> None:
    # Upload synthetic balance-less credit card statement with a phantom page-break duplicate
    # using Gulf template? Instead let's upload corrupted_balance.pdf and fix row 4's debit/amount,
    # OR reject the phantom duplicate on a UAE statement! Let's test corrupted_balance.pdf live fix:
    corrupted = (fixtures_dir / "corrupted_balance.pdf").read_bytes()
    up = api_client.post(
        "/api/statements/upload",
        files={"file": ("corrupted_balance.pdf", corrupted, "application/pdf")},
    )
    assert up.status_code == 201
    detail = up.json()
    stmt_id = detail["statement"]["id"]
    assert detail["statement"]["reconciliation_status"] == "FLAGGED"
    assert detail["statement"]["discrepancy"] == "-10.00"

    row4 = next(t for t in detail["transactions"] if t["source_row_index"] == 4)
    assert row4["reconciliation_status"] == "FLAGGED"

    # Float input must be strictly rejected by Pydantic validation (422).
    float_resp = api_client.patch(
        f"/api/staging/{row4['id']}",
        json={"debit": 55.0},
    )
    assert float_resp.status_code == 422

    # Fix row 4 debit from "45.00" to "55.00" (exact decimal string) -> live Stage 5 re-validation passes!
    fix_resp = api_client.patch(
        f"/api/staging/{row4['id']}",
        json={"debit": "55.00", "description": "Cloud Hosting Services Inc. (Corrected)"},
    )
    assert fix_resp.status_code == 200
    patched = fix_resp.json()
    assert patched["statement"]["reconciliation_status"] == "PASSED"
    assert patched["statement"]["discrepancy"] == "0.00"
    assert patched["validation_errors"] == []
    assert patched["transaction"]["debit"] == "55.00"
    assert patched["transaction"]["signed_amount"] == "-55.00"
    assert patched["transaction"]["reconciliation_status"] == "PASSED"


def test_flagged_approval_requires_override_and_audit_note_then_commits_to_ledger(
    api_client: TestClient,
    corrupted_pdf_path: Path,
) -> None:
    up = api_client.post(
        "/api/statements/upload",
        files={"file": ("corrupted_balance.pdf", corrupted_pdf_path.read_bytes(), "application/pdf")},
    )
    assert up.status_code == 201
    detail = up.json()
    stmt_id = detail["statement"]["id"]
    row10 = detail["transactions"][-1]

    # Reject row 10 so we also verify rejected rows are excluded from approved ledger.
    rej = api_client.patch(
        f"/api/staging/{row10['id']}",
        json={"review_status": "REJECTED"},
    )
    assert rej.status_code == 200
    assert rej.json()["transaction"]["review_status"] == "REJECTED"

    # Attempt approval without override -> 400 FLAGGED_OVERRIDE_REQUIRED
    a1 = api_client.post(f"/api/statements/{stmt_id}/approve", json={})
    assert a1.status_code == 400
    assert a1.json()["error_code"] == "FLAGGED_OVERRIDE_REQUIRED"

    # Attempt approval with override=True but blank note -> 400
    a2 = api_client.post(
        f"/api/statements/{stmt_id}/approve",
        json={"override_flagged": True, "approval_note": "   "},
    )
    assert a2.status_code == 400
    assert a2.json()["error_code"] == "FLAGGED_OVERRIDE_REQUIRED"

    # Explicit override + audit note -> 200 APPROVED, 9 active rows committed, 1 rejected
    a3 = api_client.post(
        f"/api/statements/{stmt_id}/approve",
        json={
            "override_flagged": True,
            "approval_note": "Acknowledged bank-printed discrepancy on row 4.",
        },
    )
    assert a3.status_code == 200
    approved = a3.json()
    assert approved["committed_count"] == 9
    assert approved["rejected_count"] == 1
    assert approved["statement"]["approval_status"] == "APPROVED"
    assert approved["statement"]["approval_note"] == "Acknowledged bank-printed discrepancy on row 4."

    # Double-approve -> 409; edit after approve -> 409; delete after approve -> 409
    assert api_client.post(
        f"/api/statements/{stmt_id}/approve",
        json={"override_flagged": True, "approval_note": "Again"},
    ).status_code == 409
    assert api_client.patch(
        f"/api/staging/{detail['transactions'][0]['id']}",
        json={"description": "Cannot edit after approval"},
    ).status_code == 409
    assert api_client.delete(f"/api/statements/{stmt_id}").status_code == 409

    # Ledger endpoint returns the 9 committed rows with exact decimal strings
    ledger = api_client.get("/api/ledger/transactions").json()
    assert ledger["total_count"] == 9
    assert isinstance(ledger["total_debits"], str)
    assert isinstance(ledger["total_credits"], str)
    assert isinstance(ledger["net_amount"], str)


def test_coverage_matrix_and_delete_unapproved_statement(
    api_client: TestClient,
    fixtures_dir: Path,
) -> None:
    for fname in ("cbd_synthetic.pdf", "enbd_synthetic.pdf", "fab_synthetic.pdf", "mashreq_synthetic.pdf"):
        r = api_client.post(
            "/api/statements/upload",
            files={"file": (fname, (fixtures_dir / fname).read_bytes(), "application/pdf")},
        )
        assert r.status_code == 201

    cov = api_client.get("/api/statements/coverage")
    assert cov.status_code == 200
    matrix = cov.json()
    assert len(matrix["banks"]) == 4
    assert len(matrix["cells"]) == 4
    assert set(matrix["banks"]) == {
        "Commercial Bank of Dubai",
        "Emirates NBD",
        "First Abu Dhabi Bank",
        "Mashreq Bank",
    }

    # Delete one unapproved staged statement -> 204
    stmts = api_client.get("/api/statements").json()
    target_id = stmts[0]["id"]
    del_resp = api_client.delete(f"/api/statements/{target_id}")
    assert del_resp.status_code == 204
    assert api_client.get(f"/api/statements/{target_id}").status_code == 404


def test_static_ui_serving_and_api_404_isolation(tmp_path: Path) -> None:
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><html><body>LedgerGate UI</body></html>", encoding="utf-8")
    (dist_dir / "favicon.svg").write_text("<svg>icon</svg>", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ledgergate');", encoding="utf-8")

    application = create_app(db_path=tmp_path / "static_ui.db", static_dir=dist_dir)
    with TestClient(application) as client:
        root_resp = client.get("/")
        assert root_resp.status_code == 200
        assert "LedgerGate UI" in root_resp.text

        spa_resp = client.get("/staging/42")
        assert spa_resp.status_code == 200
        assert "LedgerGate UI" in spa_resp.text

        js_resp = client.get("/assets/app.js")
        assert js_resp.status_code == 200
        assert "console.log('ledgergate')" in js_resp.text

        icon_resp = client.get("/favicon.svg")
        assert icon_resp.status_code == 200
        assert "<svg>icon</svg>" in icon_resp.text

        health_resp = client.get("/api/health")
        assert health_resp.status_code == 200
        assert health_resp.json() == {"status": "ok", "phase": "3"}

        # Unknown /api/* routes must return JSON 404, never the SPA HTML fallback.
        missing_api = client.get("/api/does-not-exist")
        assert missing_api.status_code == 404
        assert missing_api.headers["content-type"].startswith("application/json")

        missing_root_api = client.get("/api")
        assert missing_root_api.status_code == 404
        assert missing_root_api.headers["content-type"].startswith("application/json")


def test_backup_sqlite_script_creates_verified_wal_snapshot(tmp_path: Path) -> None:
    import sqlite3
    import subprocess
    from parser.db import ExpenseTrackerDB

    live_db = tmp_path / "live.db"
    backup_dir = tmp_path / "backups"
    with ExpenseTrackerDB(live_db) as db:
        assert len(db.list_categories()) >= 16

    script_path = Path(__file__).resolve().parents[1] / "scripts" / "backup_sqlite.sh"
    proc = subprocess.run(
        [str(script_path), str(live_db), str(backup_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"Backup script failed: {proc.stderr}\n{proc.stdout}"
    assert "Backup verified" in proc.stdout

    backups = list(backup_dir.glob("expenses-*.db"))
    assert len(backups) == 1
    snap_path = backups[0]
    assert (snap_path.stat().st_mode & 0o777) == 0o600

    conn = sqlite3.connect(str(snap_path))
    try:
        assert conn.execute("PRAGMA integrity_check;").fetchone()[0] == "ok"
        cat_count = conn.execute("SELECT COUNT(*) FROM categories;").fetchone()[0]
        assert cat_count >= 16
    finally:
        conn.close()

