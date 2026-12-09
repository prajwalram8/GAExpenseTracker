"""Tests for the 5 Phase 1 hardening upgrades:
1. Declarative bank template engine (BankTemplateConfig + TemplateStatementParser)
2. Year-less date inference + Dec->Jan rollover + 2-digit years
3. Credit-card sign polarity & liability reconciliation
4. Indian (1,23,456.78) & European (1.234,56) amount parsing & token matching
5. Dual dates (transaction_date + post_date), reference, & page-break duplicate detection
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from parser.adapters.template import BankTemplateConfig, TemplateStatementParser
from parser.db import ExpenseTrackerDB
from parser.models import normalize_date, parse_decimal, parse_signed_amount
from parser.pipeline import StatementIngestionPipeline
from parser.registry import ParserRegistry
from tests.generate_fixtures import (
    build_credit_card_statement_bytes,
    build_standard_statement_bytes,
)


def _gulf_cc_template() -> TemplateStatementParser:
    return TemplateStatementParser(
        BankTemplateConfig(
            name="gulf_synthetic_cc",
            detect_patterns=[r"Gulf Synthetic Credit Card"],
            statement_type="credit_card",
            currency="AED",
            day_first=True,
        )
    )


def test_yearless_date_inference_handles_dec_to_jan_rollover_and_leap_year() -> None:
    assert (
        normalize_date("28 Dec", period_start="2025-12-15", period_end="2026-01-14")
        == "2025-12-28"
    )
    assert (
        normalize_date("03 Jan", period_start="2025-12-15", period_end="2026-01-14")
        == "2026-01-03"
    )
    assert (
        normalize_date("31/12", day_first=True, period_start="2025-12-15", period_end="2026-01-14")
        == "2025-12-31"
    )
    assert (
        normalize_date("01/04", day_first=False, period_start="2025-12-15", period_end="2026-01-14")
        == "2026-01-04"
    )
    assert (
        normalize_date("29 Feb", period_start="2024-02-01", period_end="2024-02-29")
        == "2024-02-29"
    )
    assert normalize_date("05/01/26", day_first=True) == "2026-01-05"


def test_indian_and_european_decimal_and_credit_card_polarity_helpers() -> None:
    assert parse_decimal("1,23,456.78") == Decimal("123456.78")
    assert parse_decimal("12,34,56,789.00") == Decimal("123456789.00")
    assert parse_decimal("1.234,56") == Decimal("1234.56")
    assert parse_decimal("45,67") == Decimal("45.67")
    assert parse_decimal("1.234,56 EUR", decimal_format="european") == Decimal("1234.56")
    # 3-decimal Gulf currencies (e.g. KWD/BHD) stay exact in auto mode.
    assert parse_decimal("12.345") == Decimal("12.345")

    # Credit card polarity: positive = purchase (debit), negative/CR = payment/refund (credit).
    assert parse_signed_amount("245.50", credit_card_polarity=True) == (
        Decimal("245.50"),
        Decimal("0.00"),
    )
    assert parse_signed_amount("1,000.00 CR", credit_card_polarity=True) == (
        Decimal("0.00"),
        Decimal("1000.00"),
    )
    assert parse_signed_amount("-75.00", credit_card_polarity=True) == (
        Decimal("0.00"),
        Decimal("75.00"),
    )


def test_declarative_credit_card_template_end_to_end_reconciliation_and_staging(
    temp_db: ExpenseTrackerDB,
    credit_card_pdf_path: Path,
) -> None:
    registry = ParserRegistry(adapters=[_gulf_cc_template()])
    pipeline = StatementIngestionPipeline(db=temp_db, registry=registry)

    result = pipeline.ingest(credit_card_pdf_path)

    assert result.validation_report.status == "PASSED"
    assert result.validation_report.statement_reconciliation_passed is True
    assert result.validation_report.running_balance_checked is False
    assert result.validation_report.total_debits == Decimal("2129.50")
    assert result.validation_report.total_credits == Decimal("1075.00")
    assert result.validation_report.computed_closing_balance == Decimal("2554.50")

    meta = result.parsed_statement.metadata
    assert meta.parser_name == "gulf_synthetic_cc"
    assert meta.statement_type == "credit_card"
    assert meta.currency == "AED"
    assert meta.period_start == "2025-12-15"
    assert meta.period_end == "2026-01-14"

    txns = result.parsed_statement.transactions
    assert len(txns) == 7

    # Dec -> Jan year rollover + dual dates + wrapped description + reference + negative signed expense
    assert txns[0].transaction_date == "2025-12-20"
    assert txns[0].post_date == "2025-12-21"
    assert txns[0].reference == "REF1001"
    assert txns[0].description == "Carrefour Hypermarket Dubai Grocery & Home"
    assert txns[0].debit == Decimal("245.50")
    assert txns[0].signed_amount == Decimal("-245.50")

    # Payment marked CR -> credit (positive signed_amount)
    assert txns[2].debit == Decimal("0.00")
    assert txns[2].credit == Decimal("1000.00")
    assert txns[2].signed_amount == Decimal("1000.00")

    # Transaction on 31 Dec posting on 02 Jan across the year boundary!
    assert txns[3].transaction_date == "2025-12-31"
    assert txns[3].post_date == "2026-01-02"
    assert txns[4].transaction_date == "2026-01-04"
    assert txns[4].post_date == "2026-01-05"
    assert txns[4].page_number == 2

    # SQLite persistence check for statement_type, post_date, reference, and staging gate.
    stmt = temp_db.get_statement(result.statement_id)
    assert stmt is not None
    assert stmt["statement_type"] == "credit_card"
    staged = temp_db.get_staging_transactions(result.statement_id)
    assert staged[3]["transaction_date"] == "2025-12-31"
    assert staged[3]["post_date"] == "2026-01-02"
    assert staged[3]["reference"] == "REF1003"
    assert temp_db.count_approved_transactions() == 0


def test_indian_and_european_statements_pass_reconciliation(
    temp_db: ExpenseTrackerDB,
    indian_pdf_path: Path,
    european_pdf_path: Path,
) -> None:
    euro_template = TemplateStatementParser(
        BankTemplateConfig(
            name="euro_synthetic",
            detect_patterns=[r"Euro Synthetic Bank"],
            currency="EUR",
            decimal_format="european",
        )
    )
    registry = ParserRegistry(adapters=[euro_template])
    pipeline = StatementIngestionPipeline(db=temp_db, registry=registry)

    ind_result = pipeline.ingest(indian_pdf_path)
    assert ind_result.validation_report.status == "PASSED"
    assert ind_result.parsed_statement.metadata.currency == "INR"
    assert ind_result.parsed_statement.transactions[0].credit == Decimal("123456.78")
    assert ind_result.parsed_statement.transactions[0].transaction_date == "2026-01-03"
    assert ind_result.validation_report.computed_closing_balance == Decimal("260956.28")

    eur_result = pipeline.ingest(european_pdf_path)
    assert eur_result.validation_report.status == "PASSED"
    assert eur_result.parsed_statement.metadata.parser_name == "euro_synthetic"
    assert eur_result.parsed_statement.metadata.currency == "EUR"
    assert eur_result.parsed_statement.transactions[0].credit == Decimal("2345.67")
    assert eur_result.parsed_statement.transactions[1].debit == Decimal("45.67")
    assert eur_result.validation_report.computed_closing_balance == Decimal("2400.00")


def test_carryover_page_break_duplicate_with_identical_running_balance_is_deduplicated(
    temp_db: ExpenseTrackerDB,
) -> None:
    pdf_bytes = build_standard_statement_bytes(inject_carryover_duplicate=True)
    pipeline = StatementIngestionPipeline(db=temp_db)

    result = pipeline.ingest(pdf_bytes, filename="carryover_dup.pdf")
    assert result.validation_report.status == "PASSED"
    assert len(result.parsed_statement.transactions) == 10
    assert [t.source_row_index for t in result.parsed_statement.transactions] == list(
        range(1, 11)
    )


def test_balanceless_credit_card_page_break_duplicate_is_flagged_with_exact_row(
    temp_db: ExpenseTrackerDB,
) -> None:
    pdf_bytes = build_credit_card_statement_bytes(inject_page_break_duplicate=True)
    registry = ParserRegistry(adapters=[_gulf_cc_template()])
    pipeline = StatementIngestionPipeline(db=temp_db, registry=registry)

    result = pipeline.ingest(pdf_bytes, filename="cc_page_break_dup.pdf")
    assert result.validation_report.status == "FLAGGED"

    dup_issues = [
        i
        for i in result.validation_report.issues
        if i.code == "PAGE_BREAK_DUPLICATE_SUSPECTED"
    ]
    assert len(dup_issues) == 1
    assert dup_issues[0].page_number == 2
    assert dup_issues[0].source_row_index == 5

    staged = temp_db.get_staging_transactions(result.statement_id)
    row5 = next(r for r in staged if r["source_row_index"] == 5)
    assert row5["reconciliation_status"] == "FLAGGED"
    assert row5["validation_errors"][0]["code"] == "PAGE_BREAK_DUPLICATE_SUSPECTED"
