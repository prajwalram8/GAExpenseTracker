"""Integration tests for Stage 6 SQLite staging persistence and end-to-end 6-stage pipeline."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest

from parser.db import ExpenseTrackerDB
from parser.exceptions import DuplicateStatementError, InvalidPasswordError, PasswordRequiredError
from parser.pipeline import StatementIngestionPipeline
from tests.generate_fixtures import ENCRYPTED_FIXTURE_PASSWORD


def test_sqlite_schema_uses_no_real_columns(temp_db: ExpenseTrackerDB) -> None:
    for table in ("statements", "staging_transactions", "transactions", "categories", "categorization_rules"):
        col_types = temp_db.get_column_types(table)
        assert col_types, f"Expected columns on table {table}"
        assert all(
            "REAL" not in col_type and "FLOAT" not in col_type and "DOUBLE" not in col_type
            for col_type in col_types.values()
        ), f"Floating-point SQLite column detected in {table}: {col_types}"


def test_end_to_end_clean_statement_stages_and_never_auto_commits_to_ledger(
    temp_db: ExpenseTrackerDB,
    clean_pdf_path: Path,
) -> None:
    pipeline = StatementIngestionPipeline(db=temp_db)
    result = pipeline.ingest(clean_pdf_path)

    assert result.validation_report.status == "PASSED"
    assert result.was_encrypted is False

    stmt = temp_db.get_statement(result.statement_id)
    assert stmt is not None
    assert stmt["reconciliation_status"] == "PASSED"
    assert stmt["opening_balance"] == Decimal("2500.00")
    assert stmt["closing_balance"] == Decimal("6513.40")
    assert stmt["opening_balance_minor"] == 250000
    assert stmt["closing_balance_minor"] == 651340
    assert stmt["validation_errors"] == []

    staged = temp_db.get_staging_transactions(result.statement_id)
    assert len(staged) == 10
    assert all(row["reconciliation_status"] == "PASSED" for row in staged)
    assert all(row["review_status"] == "PENDING" for row in staged)
    assert all(row["statement_id"] == result.statement_id for row in staged)
    assert staged[1]["debit"] == Decimal("142.85")
    assert staged[1]["debit_minor"] == 14285
    assert staged[1]["page_number"] == 1
    assert staged[1]["source_row_index"] == 2
    assert "Organic Groceries & Household Supplies" in staged[1]["description"]
    assert "Organic Groceries & Household Supplies" in staged[1]["raw_text_line"]

    # Strict Staging Gate: approved ledger must remain empty.
    assert temp_db.count_approved_transactions() == 0


def test_end_to_end_duplicate_sha256_rejected(
    temp_db: ExpenseTrackerDB,
    clean_pdf_path: Path,
) -> None:
    pipeline = StatementIngestionPipeline(db=temp_db)
    first = pipeline.ingest(clean_pdf_path)

    with pytest.raises(DuplicateStatementError) as exc_info:
        pipeline.ingest(clean_pdf_path)

    assert exc_info.value.file_sha256 == first.file_sha256
    assert len(temp_db.get_staging_transactions(first.statement_id)) == 10


def test_end_to_end_encrypted_statement_unlocks_and_never_persists_password(
    temp_db: ExpenseTrackerDB,
    encrypted_pdf_path: Path,
) -> None:
    pipeline = StatementIngestionPipeline(db=temp_db)

    with pytest.raises(PasswordRequiredError):
        pipeline.ingest(encrypted_pdf_path)

    with pytest.raises(InvalidPasswordError):
        pipeline.ingest(encrypted_pdf_path, password="wrong-password")

    result = pipeline.ingest(
        encrypted_pdf_path, password=ENCRYPTED_FIXTURE_PASSWORD
    )
    assert result.was_encrypted is True
    assert result.validation_report.status == "PASSED"

    stmt = temp_db.get_statement(result.statement_id)
    assert stmt is not None
    assert stmt["was_encrypted"] == 1
    assert temp_db.count_approved_transactions() == 0

    # Security invariant: password must never be written anywhere in the SQLite file.
    db_raw_bytes = temp_db.db_path.read_bytes()
    assert ENCRYPTED_FIXTURE_PASSWORD.encode("utf-8") not in db_raw_bytes


def test_end_to_end_corrupted_balance_stages_as_flagged_with_row_4_details(
    temp_db: ExpenseTrackerDB,
    corrupted_pdf_path: Path,
) -> None:
    pipeline = StatementIngestionPipeline(db=temp_db)
    result = pipeline.ingest(corrupted_pdf_path)

    assert result.validation_report.status == "FLAGGED"

    stmt = temp_db.get_statement(result.statement_id)
    assert stmt is not None
    assert stmt["reconciliation_status"] == "FLAGGED"
    stmt_codes = {err["code"] for err in stmt["validation_errors"]}
    assert "STATEMENT_RECONCILIATION_MISMATCH" in stmt_codes
    assert "RUNNING_BALANCE_MISMATCH" in stmt_codes

    staged = temp_db.get_staging_transactions(result.statement_id)
    assert len(staged) == 10

    row4 = next(row for row in staged if row["source_row_index"] == 4)
    assert row4["reconciliation_status"] == "FLAGGED"
    assert row4["page_number"] == 1
    assert len(row4["validation_errors"]) == 1
    assert row4["validation_errors"][0]["code"] == "RUNNING_BALANCE_MISMATCH"
    assert row4["validation_errors"][0]["expected_value"] == "5413.75"
    assert row4["validation_errors"][0]["actual_value"] == "5403.75"

    other_rows = [row for row in staged if row["source_row_index"] != 4]
    assert all(row["reconciliation_status"] == "PASSED" for row in other_rows)

    # Strict Staging Gate: approved ledger must remain empty.
    assert temp_db.count_approved_transactions() == 0
