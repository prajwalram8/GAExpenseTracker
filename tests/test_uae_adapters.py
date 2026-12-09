"""End-to-end synthetic regression tests for CBD, ENBD, FAB, and Mashreq bank adapters."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from parser.db import ExpenseTrackerDB
from parser.pipeline import StatementIngestionPipeline
from parser.registry import ParserRegistry


def test_cbd_adapter_synthetic_end_to_end(
    temp_db: ExpenseTrackerDB,
    fixtures_dir: Path,
) -> None:
    pipeline = StatementIngestionPipeline(
        db=temp_db, registry=ParserRegistry.with_default_adapters()
    )
    result = pipeline.ingest(fixtures_dir / "cbd_synthetic.pdf")

    assert result.parsed_statement.metadata.parser_name == "cbd_credit_card"
    assert result.parsed_statement.metadata.currency == "AED"
    assert result.parsed_statement.metadata.statement_type == "credit_card"
    assert result.parsed_statement.metadata.period_start == "2025-12-13"
    assert result.parsed_statement.metadata.period_end == "2026-01-12"
    assert result.validation_report.status == "PASSED"
    assert result.validation_report.computed_closing_balance == Decimal("550.25")
    assert len(result.parsed_statement.transactions) == 4
    # Bottom-of-page row at y=786 captured cleanly (not clipped by footer).
    assert result.parsed_statement.transactions[-1].debit == Decimal("80.00")
    assert result.parsed_statement.transactions[1].credit == Decimal("1000.00")
    assert temp_db.count_approved_transactions() == 0


def test_enbd_adapter_synthetic_end_to_end(
    temp_db: ExpenseTrackerDB,
    fixtures_dir: Path,
) -> None:
    pipeline = StatementIngestionPipeline(
        db=temp_db, registry=ParserRegistry.with_default_adapters()
    )
    result = pipeline.ingest(fixtures_dir / "enbd_synthetic.pdf")

    assert result.parsed_statement.metadata.parser_name == "enbd_credit_card"
    assert result.parsed_statement.metadata.currency == "AED"
    assert result.parsed_statement.metadata.period_start == "2026-02-21"
    assert result.parsed_statement.metadata.period_end == "2026-03-20"
    assert result.validation_report.status == "PASSED"
    # Uses Total Payment Due (150.00) rather than IPP-inflated Current Balance (1050.00).
    assert result.validation_report.computed_closing_balance == Decimal("150.00")
    assert len(result.parsed_statement.transactions) == 3
    # Inline FX text & continuation FX rate line stay merged in description.
    row1 = result.parsed_statement.transactions[0]
    assert "10.49 USD" in row1.description
    assert "(1 AED USD 0.2639)" in row1.description
    assert row1.debit == Decimal("39.75")
    # No-space "900.00CR" parsed as credit.
    assert result.parsed_statement.transactions[2].credit == Decimal("900.00")
    assert temp_db.count_approved_transactions() == 0


def test_fab_adapter_synthetic_end_to_end(
    temp_db: ExpenseTrackerDB,
    fixtures_dir: Path,
) -> None:
    pipeline = StatementIngestionPipeline(
        db=temp_db, registry=ParserRegistry.with_default_adapters()
    )
    result = pipeline.ingest(fixtures_dir / "fab_synthetic.pdf")

    assert result.parsed_statement.metadata.parser_name == "fab_credit_card"
    assert result.parsed_statement.metadata.currency == "AED"
    assert result.parsed_statement.metadata.period_end == "2026-05-01"
    assert result.validation_report.status == "PASSED"
    assert result.validation_report.computed_closing_balance == Decimal("250.00")

    txns = result.parsed_statement.transactions
    # 5 real rows (EB BOOKING memo excluded; Page 2 remittance skipped; Page 3 rows parsed).
    assert len(txns) == 5
    assert all(t.description.upper() != "EB BOOKING" for t in txns)
    # Payment note continuation lines merged into payment row.
    payment_row = next(t for t in txns if t.credit == Decimal("500.00"))
    assert "Principle AED 500.00" in payment_row.description
    # Page 3 transactions captured with page_number == 3 and non-AED original currency noted.
    page3_txns = [t for t in txns if t.page_number == 3]
    assert len(page3_txns) == 2
    assert "USD 13.61" in page3_txns[1].description
    assert temp_db.count_approved_transactions() == 0


def test_mashreq_adapter_synthetic_end_to_end(
    temp_db: ExpenseTrackerDB,
    fixtures_dir: Path,
) -> None:
    pipeline = StatementIngestionPipeline(
        db=temp_db, registry=ParserRegistry.with_default_adapters()
    )
    result = pipeline.ingest(fixtures_dir / "mashreq_synthetic.pdf")

    assert result.parsed_statement.metadata.parser_name == "mashreq_credit_card"
    assert result.parsed_statement.metadata.currency == "AED"
    assert result.parsed_statement.metadata.period_start == "2025-12-24"
    assert result.parsed_statement.metadata.period_end == "2026-01-23"
    assert result.validation_report.status == "PASSED"
    assert result.validation_report.computed_closing_balance == Decimal("775.00")

    txns = result.parsed_statement.transactions
    # Duplicate loyalty points redemption recap deduplicated -> 4 unique transactions.
    assert len(txns) == 4
    # Year-less Dec -> Jan rollover inferred cleanly.
    assert txns[0].transaction_date == "2025-12-28"
    assert txns[0].post_date == "2025-12-29"
    assert txns[0].reference == "74000000000000000000001"
    assert txns[1].transaction_date == "2026-01-05"
    # Trailing "-" credits parsed as credits.
    assert txns[2].credit == Decimal("200.00")
    assert txns[3].credit == Decimal("800.00")
    assert temp_db.count_approved_transactions() == 0
