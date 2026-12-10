"""End-to-end FastAPI integration tests for Phase 3 categorization, insights dashboard, and CSV export."""

from __future__ import annotations

import csv
import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.app import create_app


@pytest.fixture
def phase3_client(tmp_path: Path) -> TestClient:
    application = create_app(db_path=tmp_path / "phase3_api.db")
    with TestClient(application) as client:
        yield client


def _ingest_and_approve(client: TestClient, pdf_path: Path) -> int:
    up = client.post(
        "/api/statements/upload",
        files={"file": (pdf_path.name, pdf_path.read_bytes(), "application/pdf")},
    )
    assert up.status_code == 201
    stmt_id = up.json()["statement"]["id"]
    app_resp = client.post(f"/api/statements/{stmt_id}/approve", json={})
    assert app_resp.status_code == 200
    return stmt_id


def test_categories_rules_crud_and_invalid_regex_rejected(
    phase3_client: TestClient,
) -> None:
    cats = phase3_client.get("/api/categories")
    assert cats.status_code == 200
    assert len(cats.json()) >= 15

    # Create custom category
    new_cat = phase3_client.post(
        "/api/categories",
        json={
            "name": "Pet Care",
            "default_entry_kind": "EXPENSE",
            "color_hex": "#16a34a",
            "is_spend": True,
        },
    )
    assert new_cat.status_code == 201
    cat_id = new_cat.json()["id"]
    assert new_cat.json()["slug"] == "pet_care"

    # Duplicate category -> 409
    dup_cat = phase3_client.post(
        "/api/categories",
        json={"name": "Pet Care", "color_hex": "#16a34a"},
    )
    assert dup_cat.status_code == 409

    # Invalid regex -> 422
    bad_rule = phase3_client.post(
        "/api/rules",
        json={
            "name": "Bad Regex",
            "priority": 40,
            "match_type": "regex",
            "pattern": "[unterminated",
            "category_id": cat_id,
            "entry_kind": "EXPENSE",
        },
    )
    assert bad_rule.status_code == 422

    # Valid rule -> 201, patch -> 200, delete -> 204
    created = phase3_client.post(
        "/api/rules",
        json={
            "name": "Vet Clinic",
            "priority": 40,
            "match_type": "contains",
            "pattern": "vet clinic",
            "category_id": cat_id,
            "entry_kind": "EXPENSE",
            "merchant_normalized": "Vet Clinic",
        },
    )
    assert created.status_code == 201
    rule_id = created.json()["id"]

    patched = phase3_client.patch(
        f"/api/rules/{rule_id}", json={"is_active": False, "priority": 35}
    )
    assert patched.status_code == 200
    assert patched.json()["is_active"] is False
    assert patched.json()["priority"] == 35

    deleted = phase3_client.delete(f"/api/rules/{rule_id}")
    assert deleted.status_code == 204


def test_full_phase3_insights_dashboard_reapply_override_and_csv_export(
    phase3_client: TestClient,
    fixtures_dir: Path,
) -> None:
    # Ingest & approve all 4 synthetic UAE credit card statements (AED)
    for fname in (
        "cbd_synthetic.pdf",
        "enbd_synthetic.pdf",
        "fab_synthetic.pdf",
        "mashreq_synthetic.pdf",
    ):
        _ingest_and_approve(phase3_client, fixtures_dir / fname)

    # Check Insights Dashboard exact decimal math & zero floats
    dash_resp = phase3_client.get("/api/insights/dashboard?currency=AED")
    assert dash_resp.status_code == 200
    dash = dash_resp.json()

    kpis = dash["kpis"]
    assert kpis["currency"] == "AED"
    assert isinstance(kpis["net_spend"], str)
    assert isinstance(kpis["total_card_payments"], str)
    assert isinstance(kpis["total_cashback"], str)
    # Verify exact AED net spend across all 4 synthetic UAE statements:
    # CBD expenses: 350.25 + 120.00 + 80.00 = 550.25 (1000.00 payment excluded)
    # ENBD expenses: 39.75 + 110.25 = 150.00 (900.00 Full balance IPP excluded)
    # FAB expenses: 600.00 + 200.00 + 50.00 = 850.00 (600.00 EPP CR Adj + 500.00 payment excluded)
    # Mashreq expenses: 325.00 + 250.00 = 575.00 (200.00 loyalty redemption cashback + 800.00 payment excluded)
    # Total Net Spend = 550.25 + 150.00 + 850.00 + 575.00 = 2125.25!
    assert kpis["net_spend"] == "2125.25"
    assert kpis["total_cashback"] == "200.00"
    assert kpis["total_card_payments"] == "2300.00"
    assert len(dash["bank_comparison"]) == 4

    # Add a rule for the uncategorized "BOTTOM PAGE TEST CHARGE" row and reapply
    cats = phase3_client.get("/api/categories").json()
    shopping_id = next(c["id"] for c in cats if c["slug"] == "shopping_retail")
    # Verify rule dry-run preview before saving
    prev_resp = phase3_client.post(
        "/api/rules/preview",
        json={
            "priority": 30,
            "match_type": "contains",
            "pattern": "BOTTOM PAGE TEST CHARGE",
            "category_id": shopping_id,
            "entry_kind": "EXPENSE",
        },
    )
    assert prev_resp.status_code == 200
    prev_data = prev_resp.json()
    assert prev_data["match_count"] == 1
    assert prev_data["would_change_count"] == 1
    assert prev_data["protected_manual_count"] == 0
    assert len(prev_data["samples"]) == 1

    # Invalid regex in preview returns 422
    bad_prev = phase3_client.post(
        "/api/rules/preview",
        json={
            "priority": 30,
            "match_type": "regex",
            "pattern": "(unclosed",
            "category_id": shopping_id,
            "entry_kind": "EXPENSE",
        },
    )
    assert bad_prev.status_code == 422

    # Continuous coverage months (2026-01 through 2026-05 includes missing 2026-02 and 2026-04)
    cov = phase3_client.get("/api/statements/coverage").json()
    assert "2026-02" in cov["months"]
    assert "2026-04" in cov["months"]

    # Comparison KPIs present on Insights dashboard
    dash_cmp = phase3_client.get("/api/insights/dashboard").json()["comparisons"]
    assert dash_cmp["latest_month"] is not None
    assert dash_cmp["three_month_avg_spend"] is not None
    assert dash_cmp["months_in_average"] >= 2

    phase3_client.post(
        "/api/rules",
        json={
            "name": "Bottom Charge Test",
            "priority": 30,
            "match_type": "contains",
            "pattern": "BOTTOM PAGE TEST CHARGE",
            "category_id": shopping_id,
            "entry_kind": "EXPENSE",
            "merchant_normalized": "Test Merchant",
        },
    )
    reapply = phase3_client.post("/api/rules/reapply")
    assert reapply.status_code == 200
    assert reapply.json()["updated_count"] >= 1

    # Verify manual override via PATCH /api/ledger/transactions/{id}/category
    ledger = phase3_client.get("/api/ledger/transactions").json()
    assert ledger["real_spend"] == "2125.25"
    assert ledger["card_payments"] == "2300.00"
    first_tx_id = ledger["items"][0]["id"]
    travel_id = next(c["id"] for c in cats if c["slug"] == "travel_airlines")
    ov = phase3_client.patch(
        f"/api/ledger/transactions/{first_tx_id}/category",
        json={"category_id": travel_id, "entry_kind": "EXPENSE"},
    )
    assert ov.status_code == 200
    assert ov.json()["is_manual_override"] is True
    assert ov.json()["category_slug"] == "travel_airlines"

    # Verify CSV export
    csv_resp = phase3_client.get("/api/ledger/export.csv")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    rows = list(csv.DictReader(io.StringIO(csv_resp.text)))
    assert len(rows) == ledger["total_count"]
    assert set(rows[0].keys()) >= {
        "transaction_date",
        "bank_name",
        "merchant",
        "category",
        "entry_kind",
        "debit",
        "credit",
        "page_number",
        "source_row_index",
    }
