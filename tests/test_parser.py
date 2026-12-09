"""Unit tests for Stages 2-4: registry, coordinate-aware extraction, normalization, and provenance."""

from __future__ import annotations

import io
from decimal import Decimal
from pathlib import Path

import pdfplumber
import pytest

from parser.adapters.base import BaseStatementParser
from parser.adapters.generic import GenericTableParser
from parser.models import (
    NormalizedTransaction,
    ParsedStatement,
    StatementMetadata,
    decimal_to_minor_units,
    minor_units_to_decimal,
    normalize_date,
    parse_decimal,
    parse_signed_amount,
)
from parser.preflight import run_preflight
from parser.registry import ParserRegistry


class _CustomAcmeAdapter(BaseStatementParser):
    name = "acme_custom"

    def detect(self, first_page_text: str) -> bool:
        return "Acme Synthetic Bank" in first_page_text

    def parse(self, pdf: pdfplumber.PDF) -> ParsedStatement:
        parsed = GenericTableParser().parse(pdf)
        updated_meta = parsed.metadata.model_copy(update={"parser_name": self.name})
        return parsed.model_copy(update={"metadata": updated_meta})


def test_registry_falls_back_to_generic_when_no_adapter_matches() -> None:
    registry = ParserRegistry()
    resolved = registry.resolve("Some Unknown Regional Credit Union")
    assert isinstance(resolved, GenericTableParser)


def test_registry_matches_registered_adapter_in_order(clean_pdf_path: Path) -> None:
    preflight = run_preflight(clean_pdf_path)
    registry = ParserRegistry()
    registry.register(_CustomAcmeAdapter())

    with pdfplumber.open(io.BytesIO(preflight.unlocked_pdf_bytes)) as pdf:
        parsed = registry.parse(preflight.first_page_text, pdf)

    assert parsed.metadata.parser_name == "acme_custom"


def test_generic_parser_strips_headers_footers_and_merges_wrapped_descriptions(
    clean_pdf_path: Path,
) -> None:
    preflight = run_preflight(clean_pdf_path)
    registry = ParserRegistry()

    with pdfplumber.open(io.BytesIO(preflight.unlocked_pdf_bytes)) as pdf:
        parsed = registry.parse(preflight.first_page_text, pdf)

    assert parsed.metadata.bank_name == "Acme Synthetic Bank"
    assert parsed.metadata.account_number_masked == "****4821"
    assert parsed.metadata.currency == "USD"
    assert parsed.metadata.period_start == "2026-01-01"
    assert parsed.metadata.period_end == "2026-01-31"
    assert parsed.metadata.opening_balance == Decimal("2500.00")
    assert parsed.metadata.closing_balance == Decimal("6513.40")
    assert len(parsed.transactions) == 10

    # Verify 2-line wrapped description merge (row 1).
    row1 = parsed.transactions[0]
    assert row1.source_row_index == 1
    assert row1.page_number == 1
    assert row1.description == (
        "Direct Deposit - Acme Payroll Ref: PAY-20260102-001 Direct Credit"
    )
    assert "\n" in row1.raw_text_line
    assert row1.credit == Decimal("3200.00")
    assert row1.debit == Decimal("0.00")
    assert row1.signed_amount == Decimal("3200.00")

    # Verify 3-line wrapped description merge (row 2).
    row2 = parsed.transactions[1]
    assert row2.source_row_index == 2
    assert row2.page_number == 1
    assert row2.description == (
        "Whole Foods Market #104 Organic Groceries & Household Supplies "
        "Card Ending 4821 POS Purchase"
    )
    assert row2.debit == Decimal("142.85")
    assert row2.signed_amount == Decimal("-142.85")

    # Verify page 2 provenance and header/footer stripping.
    row7 = parsed.transactions[6]
    assert row7.source_row_index == 7
    assert row7.page_number == 2
    assert row7.description == (
        "Metro Transit Monthly Pass Auto-Renew Commuter Subscription"
    )

    for txn in parsed.transactions:
        assert "Page 1 of 2" not in txn.description
        assert "Page 2 of 2" not in txn.description
        assert "Confidential" not in txn.description
        assert "Statement Continuation" not in txn.description


def test_generic_parser_supports_signed_single_amount_column(
    signed_amount_pdf_path: Path,
) -> None:
    preflight = run_preflight(signed_amount_pdf_path)
    registry = ParserRegistry()

    with pdfplumber.open(io.BytesIO(preflight.unlocked_pdf_bytes)) as pdf:
        parsed = registry.parse(preflight.first_page_text, pdf)

    assert len(parsed.transactions) == 5
    # Dates normalized from multiple formats to ISO-8601.
    assert [t.transaction_date for t in parsed.transactions] == [
        "2026-01-02",
        "2026-01-05",
        "2026-01-08",
        "2026-01-12",
        "2026-01-15",
    ]
    assert parsed.transactions[0].credit == Decimal("500.00")
    assert parsed.transactions[0].description == "Payroll Bonus Quarterly Payout"
    assert parsed.transactions[1].debit == Decimal("42.50")
    assert parsed.transactions[2].debit == Decimal("85.25")
    assert parsed.transactions[3].credit == Decimal("15.00")
    assert parsed.transactions[4].debit == Decimal("60.00")


def test_strict_decimal_rejects_floats() -> None:
    with pytest.raises(TypeError):
        parse_decimal(12.34)  # type: ignore[arg-type]

    with pytest.raises(TypeError):
        NormalizedTransaction(
            transaction_date="2026-01-01",
            description="Test",
            debit=10.5,  # type: ignore[arg-type]
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=1,
            raw_text_line="2026-01-01 Test 10.50",
        )


def test_minor_unit_and_date_and_signed_helpers() -> None:
    assert decimal_to_minor_units(Decimal("1234.56")) == 123456
    assert minor_units_to_decimal(123456) == Decimal("1234.56")
    assert normalize_date("15/01/2026") == "2026-01-15"
    assert normalize_date("Jan 15, 2026") == "2026-01-15"
    assert parse_signed_amount("(45.00)") == (Decimal("45.00"), Decimal("0.00"))
    assert parse_signed_amount("15.00 CR") == (Decimal("0.00"), Decimal("15.00"))
    assert parse_signed_amount("60.00 DR") == (Decimal("60.00"), Decimal("0.00"))
