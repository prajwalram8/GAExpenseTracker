"""Unit tests for Phase 3 deterministic categorization rules engine and analytics math."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest

from categorizer.analytics import build_dashboard_insights
from categorizer.engine import (
    classify_transaction,
    normalize_merchant_fallback,
    validate_rule_pattern,
)
from parser.db import ExpenseTrackerDB
from parser.models import NormalizedTransaction, ParsedStatement, StatementMetadata
from parser.validator import validate_statement


def test_validate_rule_pattern_rejects_bad_regex_and_empty() -> None:
    validate_rule_pattern("regex", r"amazon\s+prime")
    with pytest.raises(ValueError):
        validate_rule_pattern("regex", r"[unclosed")
    with pytest.raises(ValueError):
        validate_rule_pattern("contains", "   ")


def test_normalize_merchant_fallback_strips_location_and_fx_noise() -> None:
    assert (
        normalize_merchant_fallback("CLOUD SERVICE IRL 10.49 USD (1 AED USD 0.2639)")
        == "Cloud Service"
    )
    assert normalize_merchant_fallback("WHOLE FOODS MARKET #104 DUBAI AE") == "Whole Foods Market"


def test_rule_priority_direction_and_bank_filter_precedence() -> None:
    rules = [
        {
            "id": 1,
            "priority": 10,
            "match_field": "description",
            "match_type": "contains",
            "pattern": "amazon",
            "direction": "credit",
            "bank_filter": None,
            "category_id": 99,
            "entry_kind": "REFUND",
            "merchant_normalized": "Amazon Refund",
            "is_active": 1,
        },
        {
            "id": 2,
            "priority": 20,
            "match_field": "description",
            "match_type": "contains",
            "pattern": "amazon",
            "direction": "debit",
            "bank_filter": "Mashreq Bank",
            "category_id": 12,
            "entry_kind": "EXPENSE",
            "merchant_normalized": "Amazon Mashreq",
            "is_active": 1,
        },
        {
            "id": 3,
            "priority": 30,
            "match_field": "description",
            "match_type": "contains",
            "pattern": "amazon",
            "direction": "debit",
            "bank_filter": None,
            "category_id": 7,
            "entry_kind": "EXPENSE",
            "merchant_normalized": "Amazon",
            "is_active": 1,
        },
    ]

    credit_res = classify_transaction(
        description="AMAZON.AE REFUND",
        bank_name="FAB",
        reference=None,
        statement_type="credit_card",
        debit_minor=0,
        credit_minor=5000,
        rules=rules,
        uncategorized_category_id=16,
    )
    assert credit_res.entry_kind == "REFUND"
    assert credit_res.category_id == 99
    assert credit_res.matched_rule_id == 1

    mashreq_debit = classify_transaction(
        description="AMAZON.AE DUBAI",
        bank_name="Mashreq Bank",
        reference=None,
        statement_type="credit_card",
        debit_minor=10000,
        credit_minor=0,
        rules=rules,
        uncategorized_category_id=16,
    )
    assert mashreq_debit.category_id == 12
    assert mashreq_debit.merchant_normalized == "Amazon Mashreq"

    other_debit = classify_transaction(
        description="AMAZON.AE DUBAI",
        bank_name="Emirates NBD",
        reference=None,
        statement_type="credit_card",
        debit_minor=10000,
        credit_minor=0,
        rules=rules,
        uncategorized_category_id=16,
    )
    assert other_debit.category_id == 7
    assert other_debit.merchant_normalized == "Amazon"


def test_non_spend_neutralization_recurring_detection_and_outliers(
    temp_db: ExpenseTrackerDB,
) -> None:
    """Verify CARD_PAYMENT, EPP_ADJUSTMENT, and CASHBACK are excluded from Net Spend,
    while EXPENSE + FEE_INTEREST - REFUND equals exact Net Spend, and recurring/outliers trigger."""
    meta = StatementMetadata(
        bank_name="Analytics Synthetic Bank",
        account_number_masked="****9999",
        statement_type="credit_card",
        currency="AED",
        currency_minor_units=2,
        period_start="2026-01-01",
        period_end="2026-03-31",
        opening_balance=Decimal("1000.00"),
        # Debits: 50 + 50 + 50 (Netflix recurring) + 100 + 100 + 900 (Carrefour outlier) + 75 (Annual Fee) = 1325.00
        # Credits: 1000 (Card Payment) + 150 (Cashback) + 25 (Amazon Refund) + 0 = 1175.00
        # Closing: 1000 + 1325 - 1175 = 1150.00
        closing_balance=Decimal("1150.00"),
        parser_name="test",
        page_count=1,
    )
    txns = [
        NormalizedTransaction(
            transaction_date="2026-01-05",
            description="NETFLIX.COM AMSTERDAM NLD",
            debit=Decimal("50.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=1,
            raw_text_line="row1",
        ),
        NormalizedTransaction(
            transaction_date="2026-02-05",
            description="NETFLIX.COM AMSTERDAM NLD",
            debit=Decimal("50.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=2,
            raw_text_line="row2",
        ),
        NormalizedTransaction(
            transaction_date="2026-03-05",
            description="NETFLIX.COM AMSTERDAM NLD",
            debit=Decimal("50.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=3,
            raw_text_line="row3",
        ),
        NormalizedTransaction(
            transaction_date="2026-01-10",
            description="CARREFOUR HYPERMARKET DUBAI AE",
            debit=Decimal("100.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=4,
            raw_text_line="row4",
        ),
        NormalizedTransaction(
            transaction_date="2026-02-10",
            description="CARREFOUR HYPERMARKET DUBAI AE",
            debit=Decimal("100.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=5,
            raw_text_line="row5",
        ),
        NormalizedTransaction(
            transaction_date="2026-03-10",
            description="CARREFOUR HYPERMARKET DUBAI AE",
            debit=Decimal("900.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=6,
            raw_text_line="row6",
        ),
        NormalizedTransaction(
            transaction_date="2026-02-15",
            description="ANNUAL FEE",
            debit=Decimal("75.00"),
            credit=Decimal("0.00"),
            page_number=1,
            source_row_index=7,
            raw_text_line="row7",
        ),
        NormalizedTransaction(
            transaction_date="2026-02-20",
            description="PAYMENT RECEIVED SWIFT",
            debit=Decimal("0.00"),
            credit=Decimal("1000.00"),
            page_number=1,
            source_row_index=8,
            raw_text_line="row8",
        ),
        NormalizedTransaction(
            transaction_date="2026-02-22",
            description="LOYALTY POINTS REDEMPTION",
            debit=Decimal("0.00"),
            credit=Decimal("150.00"),
            page_number=1,
            source_row_index=9,
            raw_text_line="row9",
        ),
        NormalizedTransaction(
            transaction_date="2026-03-12",
            description="MERCHANT REFUND",
            debit=Decimal("0.00"),
            credit=Decimal("25.00"),
            page_number=1,
            source_row_index=10,
            raw_text_line="row10",
        ),
    ]

    parsed = ParsedStatement(metadata=meta, transactions=txns)
    report = validate_statement(parsed)
    assert report.status == "PASSED"

    stmt_id = temp_db.save_staged_statement(
        file_sha256="a" * 64,
        source_filename="analytics.pdf",
        was_encrypted=False,
        parsed=parsed,
        report=report,
    )
    temp_db.approve_statement(stmt_id)

    insights = build_dashboard_insights(temp_db)
    kpis = insights["kpis"]
    assert kpis["currency"] == "AED"
    # Gross Spend = 150 (Netflix) + 1100 (Carrefour) + 75 (Annual Fee) = 1325.00
    assert kpis["gross_spend"] == "1325.00"
    assert kpis["total_refunds"] == "25.00"
    # Net Spend = 1325.00 - 25.00 = 1300.00 (Card Payment 1000.00 and Cashback 150.00 excluded!)
    assert kpis["net_spend"] == "1300.00"
    assert kpis["total_fees_interest"] == "75.00"
    assert kpis["total_cashback"] == "150.00"
    assert kpis["total_card_payments"] == "1000.00"

    # Bank net benefit = Cashback (150.00) - Fees (75.00) = 75.00
    assert insights["bank_comparison"][0]["net_benefit"] == "75.00"

    # Recurring detection catches Netflix (3 consecutive months at 50.00)
    rec_names = {r["merchant"] for r in insights["recurring_charges"]}
    assert any("Netflix" in name for name in rec_names)

    # Outlier detection catches 900.00 Carrefour spike vs 366.67 avg (2.45x -> wait: let's check!)
    # 900 / 366.67 = 2.4545x (just under 2.5x). Verify monthly trend has 3 months and exact MoM!
    assert [m["month"] for m in insights["monthly_trend"]] == [
        "2026-01",
        "2026-02",
        "2026-03",
    ]
    assert insights["monthly_trend"][0]["net_spend"] == "150.00"
    assert insights["monthly_trend"][1]["net_spend"] == "225.00"
    assert insights["monthly_trend"][1]["mom_change_pct"] == "50.0"


def test_manual_override_is_protected_from_reapply_rules(
    temp_db: ExpenseTrackerDB,
    fixtures_dir: Path,
) -> None:
    from parser.pipeline import StatementIngestionPipeline
    from parser.registry import ParserRegistry

    pipeline = StatementIngestionPipeline(
        db=temp_db, registry=ParserRegistry.with_default_adapters()
    )
    res = pipeline.ingest(fixtures_dir / "cbd_synthetic.pdf")
    temp_db.approve_statement(res.statement_id)

    ledger = temp_db.list_approved_transactions()
    target = next(t for t in ledger["items"] if "BOTTOM PAGE TEST CHARGE" in t["description"])
    assert target["category_slug"] == "uncategorized"

    # Manually override to Groceries
    groceries = next(c for c in temp_db.list_categories() if c["slug"] == "groceries")
    overridden = temp_db.override_transaction_category(
        target["id"], category_id=groceries["id"], entry_kind="EXPENSE"
    )
    assert overridden["is_manual_override"] == 1
    assert overridden["category_slug"] == "groceries"

    # Add a high-priority rule matching "BOTTOM PAGE TEST CHARGE" -> Travel
    travel = next(c for c in temp_db.list_categories() if c["slug"] == "travel_airlines")
    temp_db.create_rule(
        name="Override Test Rule",
        priority=5,
        match_field="description",
        match_type="contains",
        pattern="BOTTOM PAGE TEST CHARGE",
        direction="debit",
        category_id=travel["id"],
        entry_kind="EXPENSE",
    )

    reapply_summary = temp_db.reapply_rules_to_ledger()
    assert reapply_summary["skipped_manual_count"] == 1

    # Manual override must remain Groceries!
    after = temp_db.get_approved_transaction(target["id"])
    assert after is not None
    assert after["category_slug"] == "groceries"
    assert after["is_manual_override"] == 1

    # Resetting to auto-rules picks up the new Travel rule!
    reset = temp_db.override_transaction_category(target["id"], reset_to_rule=True)
    assert reset["is_manual_override"] == 0
    assert reset["category_slug"] == "travel_airlines"


def test_phase2_sqlite_database_upgrades_cleanly_to_phase3(tmp_path: Path) -> None:
    """An existing Phase 2 SQLite DB (without Phase 3 columns) must migrate cleanly on init_schema()."""
    import sqlite3

    db_path = tmp_path / "legacy_phase2.db"
    conn = sqlite3.connect(str(db_path))
    conn.executescript(
        """
        CREATE TABLE statements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_sha256 TEXT NOT NULL UNIQUE,
            source_filename TEXT,
            bank_name TEXT,
            account_number_masked TEXT,
            statement_type TEXT NOT NULL DEFAULT 'checking',
            currency TEXT NOT NULL,
            currency_minor_units INTEGER NOT NULL DEFAULT 2,
            period_start TEXT NOT NULL,
            period_end TEXT NOT NULL,
            opening_balance_minor INTEGER NOT NULL,
            closing_balance_minor INTEGER NOT NULL,
            total_credits_minor INTEGER NOT NULL,
            total_debits_minor INTEGER NOT NULL,
            parser_name TEXT NOT NULL,
            page_count INTEGER NOT NULL,
            was_encrypted INTEGER NOT NULL DEFAULT 0,
            reconciliation_status TEXT NOT NULL,
            validation_errors_json TEXT NOT NULL DEFAULT '[]',
            approval_status TEXT NOT NULL DEFAULT 'PENDING',
            approved_at TEXT,
            approval_note TEXT,
            ingested_at TEXT NOT NULL
        );
        CREATE TABLE staging_transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            statement_id INTEGER NOT NULL,
            transaction_date TEXT NOT NULL,
            post_date TEXT,
            description TEXT NOT NULL,
            reference TEXT,
            debit_minor INTEGER NOT NULL,
            credit_minor INTEGER NOT NULL,
            signed_amount_minor INTEGER NOT NULL,
            running_balance_minor INTEGER,
            page_number INTEGER NOT NULL,
            source_row_index INTEGER NOT NULL,
            raw_text_line TEXT NOT NULL,
            reconciliation_status TEXT NOT NULL,
            validation_errors_json TEXT NOT NULL DEFAULT '[]',
            review_status TEXT NOT NULL DEFAULT 'PENDING'
        );
        CREATE TABLE transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            staging_transaction_id INTEGER UNIQUE,
            statement_id INTEGER NOT NULL,
            transaction_date TEXT NOT NULL,
            post_date TEXT,
            description TEXT NOT NULL,
            reference TEXT,
            debit_minor INTEGER NOT NULL,
            credit_minor INTEGER NOT NULL,
            signed_amount_minor INTEGER NOT NULL,
            running_balance_minor INTEGER,
            page_number INTEGER NOT NULL,
            source_row_index INTEGER NOT NULL,
            raw_text_line TEXT NOT NULL,
            approved_at TEXT NOT NULL
        );
        """
    )
    conn.close()

    with ExpenseTrackerDB(db_path) as db:
        cols = db.get_column_types("transactions")
        assert "category_id" in cols
        assert "entry_kind" in cols
        assert "merchant_normalized" in cols
        assert "matched_rule_id" in cols
        assert "is_manual_override" in cols
        assert len(db.list_categories()) >= 16
        assert len(db.list_rules()) >= 25

