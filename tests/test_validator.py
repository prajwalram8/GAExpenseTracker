"""Unit tests for Stage 5: reconciliation, running-balance pinpointing, and sanity checks."""

from __future__ import annotations

import io
from decimal import Decimal
from pathlib import Path

import pdfplumber

from parser.models import NormalizedTransaction, ParsedStatement, StatementMetadata
from parser.preflight import run_preflight
from parser.registry import ParserRegistry
from parser.validator import validate_statement


def _parse_pdf(path: Path) -> ParsedStatement:
    preflight = run_preflight(path)
    registry = ParserRegistry()
    with pdfplumber.open(io.BytesIO(preflight.unlocked_pdf_bytes)) as pdf:
        return registry.parse(preflight.first_page_text, pdf)


def test_clean_statement_passes_exact_reconciliation(clean_pdf_path: Path) -> None:
    parsed = _parse_pdf(clean_pdf_path)
    report = validate_statement(parsed)

    assert report.status == "PASSED"
    assert report.statement_reconciliation_passed is True
    assert report.running_balance_checked is True
    assert report.running_balance_passed is True
    assert report.computed_closing_balance == report.closing_balance == Decimal("6513.40")
    assert report.issues == []


def test_signed_amount_statement_passes_exact_reconciliation(
    signed_amount_pdf_path: Path,
) -> None:
    parsed = _parse_pdf(signed_amount_pdf_path)
    report = validate_statement(parsed)

    assert report.status == "PASSED"
    assert report.statement_reconciliation_passed is True
    assert report.running_balance_passed is True
    assert report.issues == []


def test_corrupted_balance_pinpoints_row_4_discrepancy(
    corrupted_pdf_path: Path,
) -> None:
    parsed = _parse_pdf(corrupted_pdf_path)
    report = validate_statement(parsed)

    assert report.status == "FLAGGED"
    assert report.statement_reconciliation_passed is False
    assert report.running_balance_checked is True
    assert report.running_balance_passed is False

    running_issues = [
        i for i in report.issues if i.code == "RUNNING_BALANCE_MISMATCH"
    ]
    assert len(running_issues) == 1
    issue = running_issues[0]
    assert issue.source_row_index == 4
    assert issue.page_number == 1
    assert issue.expected_value == "5413.75"
    assert issue.actual_value == "5403.75"

    stmt_issues = [
        i for i in report.issues if i.code == "STATEMENT_RECONCILIATION_MISMATCH"
    ]
    assert len(stmt_issues) == 1
    assert stmt_issues[0].expected_value == "6513.40"
    assert stmt_issues[0].actual_value == "6503.40"


def test_validator_flags_out_of_period_date_and_both_debit_and_credit() -> None:
    meta = StatementMetadata(
        bank_name="Unit Test Bank",
        account_number_masked="****0001",
        currency="USD",
        currency_minor_units=2,
        period_start="2026-01-01",
        period_end="2026-01-31",
        opening_balance=Decimal("100.00"),
        closing_balance=Decimal("105.00"),
        parser_name="test",
        page_count=1,
    )
    txns = [
        NormalizedTransaction(
            transaction_date="2025-12-31",
            description="Out of period purchase",
            debit=Decimal("10.00"),
            credit=Decimal("0.00"),
            running_balance=Decimal("90.00"),
            page_number=1,
            source_row_index=1,
            raw_text_line="2025-12-31 Out of period purchase 10.00 90.00",
        ),
        NormalizedTransaction(
            transaction_date="2026-01-15",
            description="Corrupted dual debit/credit row",
            debit=Decimal("5.00"),
            credit=Decimal("20.00"),
            running_balance=Decimal("105.00"),
            page_number=1,
            source_row_index=2,
            raw_text_line="2026-01-15 Corrupted dual debit/credit row 5.00 20.00 105.00",
        ),
    ]

    report = validate_statement(ParsedStatement(metadata=meta, transactions=txns))

    assert report.status == "FLAGGED"
    assert report.statement_reconciliation_passed is True
    assert report.running_balance_passed is True

    codes_by_row = {(i.source_row_index, i.code) for i in report.issues}
    assert (1, "DATE_OUT_OF_PERIOD") in codes_by_row
    assert (2, "BOTH_DEBIT_AND_CREDIT") in codes_by_row
