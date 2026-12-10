"""Stage 6: SQLite staging, approved ledger, and categorization persistence with integer minor units."""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from categorizer.defaults import DEFAULT_CATEGORIES, DEFAULT_RULES, ENTRY_KINDS
from categorizer.engine import (
    classify_transaction,
    rule_matches_transaction,
    validate_rule_pattern,
)
from parser.exceptions import (
    CategoryAlreadyExistsError,
    CategoryNotFoundError,
    DuplicateStatementError,
    FlaggedApprovalRequiresOverrideError,
    RuleNotFoundError,
    StagingTransactionNotFoundError,
    StatementAlreadyApprovedError,
    StatementNotFoundError,
    TransactionNotFoundError,
)
from parser.models import (
    NormalizedTransaction,
    ParsedStatement,
    StatementMetadata,
    ValidationIssue,
    ValidationReport,
    decimal_to_minor_units,
    minor_units_to_decimal,
    normalize_date,
    parse_decimal,
)
from parser.validator import validate_statement

_ENTRY_KINDS_SQL = ", ".join(f"'{k}'" for k in ENTRY_KINDS)

_SCHEMA_SQL = f"""
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE,
    default_entry_kind TEXT NOT NULL CHECK (default_entry_kind IN ({_ENTRY_KINDS_SQL})),
    color_hex TEXT NOT NULL,
    is_spend INTEGER NOT NULL DEFAULT 1 CHECK (is_spend IN (0, 1)),
    is_system INTEGER NOT NULL DEFAULT 1 CHECK (is_system IN (0, 1))
);

CREATE TABLE IF NOT EXISTS categorization_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 100,
    match_field TEXT NOT NULL DEFAULT 'description' CHECK (match_field IN ('description', 'bank_name', 'reference')),
    match_type TEXT NOT NULL DEFAULT 'contains' CHECK (match_type IN ('contains', 'regex', 'starts_with', 'exact')),
    pattern TEXT NOT NULL,
    direction TEXT NOT NULL DEFAULT 'any' CHECK (direction IN ('any', 'debit', 'credit')),
    bank_filter TEXT,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ({_ENTRY_KINDS_SQL})),
    merchant_normalized TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS statements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_sha256 TEXT NOT NULL UNIQUE,
    source_filename TEXT,
    bank_name TEXT,
    account_number_masked TEXT,
    statement_type TEXT NOT NULL DEFAULT 'checking' CHECK (statement_type IN ('checking', 'credit_card')),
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
    was_encrypted INTEGER NOT NULL DEFAULT 0 CHECK (was_encrypted IN (0, 1)),
    reconciliation_status TEXT NOT NULL CHECK (reconciliation_status IN ('PASSED', 'FLAGGED')),
    validation_errors_json TEXT NOT NULL DEFAULT '[]',
    approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED')),
    approved_at TEXT,
    approval_note TEXT,
    ingested_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staging_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    statement_id INTEGER NOT NULL REFERENCES statements(id) ON DELETE CASCADE,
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
    reconciliation_status TEXT NOT NULL CHECK (reconciliation_status IN ('PASSED', 'FLAGGED')),
    validation_errors_json TEXT NOT NULL DEFAULT '[]',
    review_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (review_status IN ('PENDING', 'APPROVED', 'REJECTED'))
);

CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    staging_transaction_id INTEGER UNIQUE REFERENCES staging_transactions(id),
    statement_id INTEGER NOT NULL REFERENCES statements(id),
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
    category_id INTEGER REFERENCES categories(id),
    entry_kind TEXT NOT NULL DEFAULT 'EXPENSE' CHECK (entry_kind IN ({_ENTRY_KINDS_SQL})),
    merchant_normalized TEXT,
    matched_rule_id INTEGER REFERENCES categorization_rules(id) ON DELETE SET NULL,
    is_manual_override INTEGER NOT NULL DEFAULT 0 CHECK (is_manual_override IN (0, 1)),
    approved_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staging_statement_id
    ON staging_transactions(statement_id);

CREATE INDEX IF NOT EXISTS idx_transactions_statement_id
    ON transactions(statement_id);

CREATE INDEX IF NOT EXISTS idx_transactions_date
    ON transactions(transaction_date);

CREATE INDEX IF NOT EXISTS idx_rules_priority
    ON categorization_rules(priority, id);
"""

_UNSET = object()
_SLUG_CLEAN_RE = re.compile(r"[^a-z0-9]+")


def _serialize_issues(issues: list[ValidationIssue]) -> str:
    return json.dumps([issue.model_dump() for issue in issues], ensure_ascii=True)


def _compute_statement_derived(record: dict[str, Any]) -> dict[str, Any]:
    minor = int(record["currency_minor_units"])
    opening = minor_units_to_decimal(record["opening_balance_minor"], minor)
    closing = minor_units_to_decimal(record["closing_balance_minor"], minor)
    credits = minor_units_to_decimal(record["total_credits_minor"], minor)
    debits = minor_units_to_decimal(record["total_debits_minor"], minor)

    if record.get("statement_type") == "credit_card":
        computed = opening + debits - credits
    else:
        computed = opening + credits - debits

    record["opening_balance"] = opening
    record["closing_balance"] = closing
    record["total_credits"] = credits
    record["total_debits"] = debits
    record["computed_closing_balance"] = computed
    record["discrepancy"] = closing - computed
    record["validation_errors"] = json.loads(record["validation_errors_json"])
    record["issue_count"] = len(record["validation_errors"])
    return record


def _decode_transaction_row(row: sqlite3.Row, minor: int) -> dict[str, Any]:
    record = dict(row)
    record["debit"] = minor_units_to_decimal(record["debit_minor"], minor)
    record["credit"] = minor_units_to_decimal(record["credit_minor"], minor)
    record["signed_amount"] = minor_units_to_decimal(
        record["signed_amount_minor"], minor
    )
    record["running_balance"] = (
        minor_units_to_decimal(record["running_balance_minor"], minor)
        if record["running_balance_minor"] is not None
        else None
    )
    if "validation_errors_json" in record:
        record["validation_errors"] = json.loads(record["validation_errors_json"])
    return record


class ExpenseTrackerDB:
    """Local-first SQLite repository enforcing the staging gate and integer minor-unit math."""

    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode = WAL;")
        self._conn.execute("PRAGMA busy_timeout = 5000;")
        self._conn.execute("PRAGMA foreign_keys = ON;")

    def __enter__(self) -> ExpenseTrackerDB:
        self.init_schema()
        return self

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
        self.close()

    @property
    def connection(self) -> sqlite3.Connection:
        return self._conn

    def init_schema(self) -> None:
        """Create tables, run idempotent Phase 2/3 column migrations, and seed starter rules."""
        self._conn.executescript(_SCHEMA_SQL)
        self._conn.execute("PRAGMA foreign_keys = ON;")

        # Phase 2 idempotent migrations on statements.
        stmt_cols = {
            str(r["name"])
            for r in self._conn.execute("PRAGMA table_info(statements)").fetchall()
        }
        if "approval_status" not in stmt_cols:
            self._conn.execute(
                "ALTER TABLE statements ADD COLUMN approval_status TEXT NOT NULL "
                "DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED'))"
            )
        if "approved_at" not in stmt_cols:
            self._conn.execute("ALTER TABLE statements ADD COLUMN approved_at TEXT")
        if "approval_note" not in stmt_cols:
            self._conn.execute("ALTER TABLE statements ADD COLUMN approval_note TEXT")

        # Phase 3 idempotent migrations on transactions.
        tx_cols = {
            str(r["name"])
            for r in self._conn.execute("PRAGMA table_info(transactions)").fetchall()
        }
        if "category_id" not in tx_cols:
            self._conn.execute(
                "ALTER TABLE transactions ADD COLUMN category_id INTEGER REFERENCES categories(id)"
            )
        if "entry_kind" not in tx_cols:
            self._conn.execute(
                f"ALTER TABLE transactions ADD COLUMN entry_kind TEXT NOT NULL DEFAULT 'EXPENSE' "
                f"CHECK (entry_kind IN ({_ENTRY_KINDS_SQL}))"
            )
        if "merchant_normalized" not in tx_cols:
            self._conn.execute(
                "ALTER TABLE transactions ADD COLUMN merchant_normalized TEXT"
            )
        if "matched_rule_id" not in tx_cols:
            self._conn.execute(
                "ALTER TABLE transactions ADD COLUMN matched_rule_id INTEGER REFERENCES categorization_rules(id)"
            )
        if "is_manual_override" not in tx_cols:
            self._conn.execute(
                "ALTER TABLE transactions ADD COLUMN is_manual_override INTEGER NOT NULL DEFAULT 0 "
                "CHECK (is_manual_override IN (0, 1))"
            )

        self._conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category_id)"
        )
        self._seed_defaults_if_empty()
        self._conn.commit()

    def _seed_defaults_if_empty(self) -> None:
        cat_count = int(
            self._conn.execute("SELECT COUNT(*) AS cnt FROM categories").fetchone()["cnt"]
        )
        if cat_count > 0:
            return

        slug_to_id: dict[str, int] = {}
        for spec in DEFAULT_CATEGORIES:
            cur = self._conn.execute(
                """
                INSERT INTO categories (slug, name, default_entry_kind, color_hex, is_spend, is_system)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    spec.slug,
                    spec.name,
                    spec.default_entry_kind,
                    spec.color_hex,
                    1 if spec.is_spend else 0,
                    1 if spec.is_system else 0,
                ),
            )
            slug_to_id[spec.slug] = int(cur.lastrowid)

        now_iso = datetime.now(timezone.utc).isoformat()
        for rule in DEFAULT_RULES:
            cat_id = slug_to_id[rule.category_slug]
            self._conn.execute(
                """
                INSERT INTO categorization_rules (
                    name, priority, match_field, match_type, pattern,
                    direction, bank_filter, category_id, entry_kind,
                    merchant_normalized, is_active, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    rule.name,
                    rule.priority,
                    rule.match_field,
                    rule.match_type,
                    rule.pattern,
                    rule.direction,
                    rule.bank_filter,
                    cat_id,
                    rule.entry_kind,
                    rule.merchant_normalized,
                    now_iso,
                ),
            )

    def _get_fallback_category_ids(self) -> tuple[int, int | None]:
        rows = self._conn.execute(
            "SELECT id, slug FROM categories WHERE slug IN ('uncategorized', 'income')"
        ).fetchall()
        by_slug = {str(r["slug"]): int(r["id"]) for r in rows}
        if "uncategorized" not in by_slug:
            self._seed_defaults_if_empty()
            rows = self._conn.execute(
                "SELECT id, slug FROM categories WHERE slug IN ('uncategorized', 'income')"
            ).fetchall()
            by_slug = {str(r["slug"]): int(r["id"]) for r in rows}
        return by_slug["uncategorized"], by_slug.get("income")

    def close(self) -> None:
        self._conn.close()

    def statement_exists(self, file_sha256: str) -> bool:
        """Return True if a statement with the given raw SHA-256 hash already exists."""
        row = self._conn.execute(
            "SELECT 1 FROM statements WHERE file_sha256 = ? LIMIT 1",
            (file_sha256,),
        ).fetchone()
        return row is not None

    def save_staged_statement(
        self,
        *,
        file_sha256: str,
        source_filename: str | None,
        was_encrypted: bool,
        parsed: ParsedStatement,
        report: ValidationReport,
    ) -> int:
        """Atomically persist a parsed statement into statements & staging_transactions.

        Staging Gate: This method NEVER writes to the approved `transactions` ledger.
        """
        if self.statement_exists(file_sha256):
            raise DuplicateStatementError(file_sha256)

        meta = parsed.metadata
        minor = meta.currency_minor_units
        ingested_at = datetime.now(timezone.utc).isoformat()

        row_issues_map: dict[int, list[ValidationIssue]] = {}
        statement_level_issues: list[ValidationIssue] = []
        for issue in report.issues:
            if issue.source_row_index is not None:
                row_issues_map.setdefault(issue.source_row_index, []).append(issue)
            else:
                statement_level_issues.append(issue)

        has_any_row_specific_errors = any(
            issue.severity == "ERROR"
            for issues in row_issues_map.values()
            for issue in issues
        )

        try:
            with self._conn:
                cursor = self._conn.execute(
                    """
                    INSERT INTO statements (
                        file_sha256,
                        source_filename,
                        bank_name,
                        account_number_masked,
                        statement_type,
                        currency,
                        currency_minor_units,
                        period_start,
                        period_end,
                        opening_balance_minor,
                        closing_balance_minor,
                        total_credits_minor,
                        total_debits_minor,
                        parser_name,
                        page_count,
                        was_encrypted,
                        reconciliation_status,
                        validation_errors_json,
                        approval_status,
                        ingested_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
                    """,
                    (
                        file_sha256,
                        source_filename,
                        meta.bank_name,
                        meta.account_number_masked,
                        meta.statement_type,
                        meta.currency,
                        minor,
                        meta.period_start,
                        meta.period_end,
                        decimal_to_minor_units(meta.opening_balance, minor),
                        decimal_to_minor_units(meta.closing_balance, minor),
                        decimal_to_minor_units(report.total_credits, minor),
                        decimal_to_minor_units(report.total_debits, minor),
                        meta.parser_name,
                        meta.page_count,
                        1 if was_encrypted else 0,
                        report.status,
                        _serialize_issues(report.issues),
                        ingested_at,
                    ),
                )
                statement_id = int(cursor.lastrowid)

                staging_rows: list[tuple[Any, ...]] = []
                for txn in parsed.transactions:
                    txn_issues = row_issues_map.get(txn.source_row_index, [])
                    if txn_issues:
                        row_status = (
                            "FLAGGED"
                            if any(i.severity == "ERROR" for i in txn_issues)
                            else "PASSED"
                        )
                        row_errors_json = _serialize_issues(txn_issues)
                    elif report.status == "FLAGGED" and not has_any_row_specific_errors:
                        row_status = "FLAGGED"
                        row_errors_json = _serialize_issues(statement_level_issues)
                    else:
                        row_status = "PASSED"
                        row_errors_json = "[]"

                    signed_val = (
                        txn.signed_amount
                        if txn.signed_amount is not None
                        else txn.credit - txn.debit
                    )
                    balance_minor = (
                        decimal_to_minor_units(txn.running_balance, minor)
                        if txn.running_balance is not None
                        else None
                    )
                    staging_rows.append(
                        (
                            statement_id,
                            txn.transaction_date,
                            txn.post_date,
                            txn.description,
                            txn.reference,
                            decimal_to_minor_units(txn.debit, minor),
                            decimal_to_minor_units(txn.credit, minor),
                            decimal_to_minor_units(signed_val, minor),
                            balance_minor,
                            txn.page_number,
                            txn.source_row_index,
                            txn.raw_text_line,
                            row_status,
                            row_errors_json,
                        )
                    )

                self._conn.executemany(
                    """
                    INSERT INTO staging_transactions (
                        statement_id,
                        transaction_date,
                        post_date,
                        description,
                        reference,
                        debit_minor,
                        credit_minor,
                        signed_amount_minor,
                        running_balance_minor,
                        page_number,
                        source_row_index,
                        raw_text_line,
                        reconciliation_status,
                        validation_errors_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    staging_rows,
                )
        except sqlite3.IntegrityError as exc:
            if "file_sha256" in str(exc) or self.statement_exists(file_sha256):
                raise DuplicateStatementError(file_sha256) from exc
            raise

        return statement_id

    def get_statement(self, statement_id: int) -> dict[str, Any] | None:
        """Fetch a statement row by ID with decoded balances, counts, and validation issues."""
        row = self._conn.execute(
            """
            SELECT
                s.*,
                (SELECT COUNT(*) FROM staging_transactions st WHERE st.statement_id = s.id) AS transaction_count,
                (SELECT COUNT(*) FROM staging_transactions st WHERE st.statement_id = s.id AND st.review_status = 'REJECTED') AS rejected_count
            FROM statements s
            WHERE s.id = ?
            """,
            (statement_id,),
        ).fetchone()
        if row is None:
            return None
        return _compute_statement_derived(dict(row))

    def list_statements(
        self,
        *,
        bank_name: str | None = None,
        reconciliation_status: str | None = None,
        approval_status: str | None = None,
    ) -> list[dict[str, Any]]:
        """List all statements ordered by period_end DESC, id DESC."""
        clauses: list[str] = []
        params: list[Any] = []
        if bank_name:
            clauses.append("s.bank_name = ?")
            params.append(bank_name)
        if reconciliation_status:
            clauses.append("s.reconciliation_status = ?")
            params.append(reconciliation_status)
        if approval_status:
            clauses.append("s.approval_status = ?")
            params.append(approval_status)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        rows = self._conn.execute(
            f"""
            SELECT
                s.*,
                (SELECT COUNT(*) FROM staging_transactions st WHERE st.statement_id = s.id) AS transaction_count,
                (SELECT COUNT(*) FROM staging_transactions st WHERE st.statement_id = s.id AND st.review_status = 'REJECTED') AS rejected_count
            FROM statements s
            {where_sql}
            ORDER BY s.period_end DESC, s.id DESC
            """,
            params,
        ).fetchall()
        return [_compute_statement_derived(dict(r)) for r in rows]

    def get_coverage_matrix(self) -> dict[str, Any]:
        """Return Bank x Month (YYYY-MM) statement coverage summary."""
        rows = self._conn.execute(
            """
            SELECT
                COALESCE(bank_name, 'Unknown Bank') AS bank_name,
                substr(period_end, 1, 7) AS month,
                id AS statement_id,
                reconciliation_status,
                approval_status
            FROM statements
            ORDER BY bank_name ASC, month ASC, id DESC
            """
        ).fetchall()

        banks: set[str] = set()
        months: set[str] = set()
        grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}

        for row in rows:
            bank = str(row["bank_name"])
            month = str(row["month"])
            banks.add(bank)
            months.add(month)
            grouped.setdefault((bank, month), []).append(dict(row))

        cells: list[dict[str, Any]] = []
        for (bank, month), items in sorted(grouped.items()):
            latest = items[0]
            cells.append(
                {
                    "bank_name": bank,
                    "month": month,
                    "statement_count": len(items),
                    "latest_statement_id": int(latest["statement_id"]),
                    "reconciliation_status": str(latest["reconciliation_status"]),
                    "approval_status": str(latest["approval_status"]),
                }
            )

        ordered_months: list[str] = []
        if months:
            min_m = min(months)
            max_m = max(months)
            cur_y, cur_mo = int(min_m[:4]), int(min_m[5:7])
            end_y, end_mo = int(max_m[:4]), int(max_m[5:7])
            while (cur_y, cur_mo) <= (end_y, end_mo):
                ordered_months.append(f"{cur_y:04d}-{cur_mo:02d}")
                cur_mo += 1
                if cur_mo > 12:
                    cur_mo = 1
                    cur_y += 1

        return {
            "banks": sorted(banks),
            "months": ordered_months,
            "cells": cells,
        }

    def get_staging_transactions(self, statement_id: int) -> list[dict[str, Any]]:
        """Fetch staged transactions for a statement ordered by source_row_index."""
        stmt = self._conn.execute(
            "SELECT currency_minor_units FROM statements WHERE id = ?", (statement_id,)
        ).fetchone()
        minor = int(stmt["currency_minor_units"]) if stmt is not None else 2

        rows = self._conn.execute(
            """
            SELECT * FROM staging_transactions
            WHERE statement_id = ?
            ORDER BY source_row_index ASC, id ASC
            """,
            (statement_id,),
        ).fetchall()

        return [_decode_transaction_row(row, minor) for row in rows]

    def get_staging_transaction(self, staging_id: int) -> dict[str, Any] | None:
        """Fetch a single staged transaction by ID."""
        row = self._conn.execute(
            """
            SELECT st.*, s.currency_minor_units
            FROM staging_transactions st
            JOIN statements s ON s.id = st.statement_id
            WHERE st.id = ?
            """,
            (staging_id,),
        ).fetchone()
        if row is None:
            return None
        minor = int(row["currency_minor_units"])
        record = _decode_transaction_row(row, minor)
        record.pop("currency_minor_units", None)
        return record

    def _revalidate_statement_in_tx(self, statement_id: int) -> ValidationReport:
        """Re-run Stage 5 validation over all non-rejected staged rows inside an open transaction."""
        stmt_row = self._conn.execute(
            "SELECT * FROM statements WHERE id = ?", (statement_id,)
        ).fetchone()
        if stmt_row is None:
            raise StatementNotFoundError(f"Statement {statement_id} not found.")

        minor = int(stmt_row["currency_minor_units"])
        metadata = StatementMetadata(
            bank_name=stmt_row["bank_name"],
            account_number_masked=stmt_row["account_number_masked"],
            statement_type=stmt_row["statement_type"],
            currency=stmt_row["currency"],
            currency_minor_units=minor,
            period_start=stmt_row["period_start"],
            period_end=stmt_row["period_end"],
            opening_balance=minor_units_to_decimal(
                stmt_row["opening_balance_minor"], minor
            ),
            closing_balance=minor_units_to_decimal(
                stmt_row["closing_balance_minor"], minor
            ),
            parser_name=stmt_row["parser_name"],
            page_count=int(stmt_row["page_count"]),
        )

        staged_rows = self._conn.execute(
            """
            SELECT * FROM staging_transactions
            WHERE statement_id = ?
            ORDER BY source_row_index ASC, id ASC
            """,
            (statement_id,),
        ).fetchall()

        active_txns: list[NormalizedTransaction] = []
        for row in staged_rows:
            if row["review_status"] == "REJECTED":
                continue
            active_txns.append(
                NormalizedTransaction(
                    transaction_date=row["transaction_date"],
                    post_date=row["post_date"],
                    description=row["description"],
                    reference=row["reference"],
                    debit=minor_units_to_decimal(row["debit_minor"], minor),
                    credit=minor_units_to_decimal(row["credit_minor"], minor),
                    running_balance=(
                        minor_units_to_decimal(row["running_balance_minor"], minor)
                        if row["running_balance_minor"] is not None
                        else None
                    ),
                    page_number=int(row["page_number"]),
                    source_row_index=int(row["source_row_index"]),
                    raw_text_line=row["raw_text_line"],
                )
            )

        report = validate_statement(
            ParsedStatement(metadata=metadata, transactions=active_txns)
        )

        self._conn.execute(
            """
            UPDATE statements
            SET total_credits_minor = ?,
                total_debits_minor = ?,
                reconciliation_status = ?,
                validation_errors_json = ?
            WHERE id = ?
            """,
            (
                decimal_to_minor_units(report.total_credits, minor),
                decimal_to_minor_units(report.total_debits, minor),
                report.status,
                _serialize_issues(report.issues),
                statement_id,
            ),
        )

        row_issues_map: dict[int, list[ValidationIssue]] = {}
        statement_level_issues: list[ValidationIssue] = []
        for issue in report.issues:
            if issue.source_row_index is not None:
                row_issues_map.setdefault(issue.source_row_index, []).append(issue)
            else:
                statement_level_issues.append(issue)

        has_any_row_specific_errors = any(
            issue.severity == "ERROR"
            for issues in row_issues_map.values()
            for issue in issues
        )

        for row in staged_rows:
            row_id = int(row["id"])
            if row["review_status"] == "REJECTED":
                self._conn.execute(
                    """
                    UPDATE staging_transactions
                    SET reconciliation_status = 'PASSED',
                        validation_errors_json = '[]'
                    WHERE id = ?
                    """,
                    (row_id,),
                )
                continue

            row_idx = int(row["source_row_index"])
            txn_issues = row_issues_map.get(row_idx, [])
            if txn_issues:
                row_status = (
                    "FLAGGED"
                    if any(i.severity == "ERROR" for i in txn_issues)
                    else "PASSED"
                )
                row_errors_json = _serialize_issues(txn_issues)
            elif report.status == "FLAGGED" and not has_any_row_specific_errors:
                row_status = "FLAGGED"
                row_errors_json = _serialize_issues(statement_level_issues)
            else:
                row_status = "PASSED"
                row_errors_json = "[]"

            self._conn.execute(
                """
                UPDATE staging_transactions
                SET reconciliation_status = ?,
                    validation_errors_json = ?
                WHERE id = ?
                """,
                (row_status, row_errors_json, row_id),
            )

        return report

    def update_staging_transaction(
        self,
        staging_id: int,
        *,
        transaction_date: Any = _UNSET,
        post_date: Any = _UNSET,
        description: Any = _UNSET,
        reference: Any = _UNSET,
        debit: Any = _UNSET,
        credit: Any = _UNSET,
        review_status: Any = _UNSET,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Edit a staged transaction and atomically re-run Stage 5 statement validation."""
        existing = self._conn.execute(
            """
            SELECT st.*, s.currency_minor_units, s.approval_status
            FROM staging_transactions st
            JOIN statements s ON s.id = st.statement_id
            WHERE st.id = ?
            """,
            (staging_id,),
        ).fetchone()
        if existing is None:
            raise StagingTransactionNotFoundError(
                f"Staging transaction {staging_id} not found."
            )
        if existing["approval_status"] == "APPROVED":
            raise StatementAlreadyApprovedError(
                f"Statement {existing['statement_id']} is already approved and immutable."
            )

        statement_id = int(existing["statement_id"])
        minor = int(existing["currency_minor_units"])

        new_txn_date = (
            normalize_date(transaction_date)
            if transaction_date is not _UNSET and transaction_date is not None
            else str(existing["transaction_date"])
        )
        if post_date is _UNSET:
            new_post_date = existing["post_date"]
        elif post_date is None or str(post_date).strip() == "":
            new_post_date = None
        else:
            new_post_date = normalize_date(post_date)

        new_description = (
            str(description).strip()
            if description is not _UNSET and description is not None
            else str(existing["description"])
        )
        if not new_description:
            raise ValueError("Transaction description cannot be empty.")

        if reference is _UNSET:
            new_reference = existing["reference"]
        elif reference is None or str(reference).strip() == "":
            new_reference = None
        else:
            new_reference = str(reference).strip()

        new_debit_dec = (
            parse_decimal(debit)
            if debit is not _UNSET and debit is not None
            else minor_units_to_decimal(int(existing["debit_minor"]), minor)
        )
        new_credit_dec = (
            parse_decimal(credit)
            if credit is not _UNSET and credit is not None
            else minor_units_to_decimal(int(existing["credit_minor"]), minor)
        )
        new_signed_dec = new_credit_dec - new_debit_dec

        if review_status is _UNSET or review_status is None:
            new_review_status = str(existing["review_status"])
        else:
            if review_status not in ("PENDING", "REJECTED"):
                raise ValueError(
                    "review_status can only be set to 'PENDING' or 'REJECTED' during staging review."
                )
            new_review_status = str(review_status)

        with self._conn:
            self._conn.execute(
                """
                UPDATE staging_transactions
                SET transaction_date = ?,
                    post_date = ?,
                    description = ?,
                    reference = ?,
                    debit_minor = ?,
                    credit_minor = ?,
                    signed_amount_minor = ?,
                    review_status = ?
                WHERE id = ?
                """,
                (
                    new_txn_date,
                    new_post_date,
                    new_description,
                    new_reference,
                    decimal_to_minor_units(new_debit_dec, minor),
                    decimal_to_minor_units(new_credit_dec, minor),
                    decimal_to_minor_units(new_signed_dec, minor),
                    new_review_status,
                    staging_id,
                ),
            )
            self._revalidate_statement_in_tx(statement_id)

        updated_stmt = self.get_statement(statement_id)
        updated_txn = self.get_staging_transaction(staging_id)
        assert updated_stmt is not None and updated_txn is not None
        return updated_stmt, updated_txn

    def approve_statement(
        self,
        statement_id: int,
        *,
        override_flagged: bool = False,
        approval_note: str | None = None,
    ) -> dict[str, Any]:
        """Explicit Staging Gate: atomically commit & auto-categorize staged rows into `transactions`."""
        stmt = self.get_statement(statement_id)
        if stmt is None:
            raise StatementNotFoundError(f"Statement {statement_id} not found.")
        if stmt["approval_status"] == "APPROVED":
            raise StatementAlreadyApprovedError(
                f"Statement {statement_id} has already been approved."
            )

        cleaned_note = approval_note.strip() if approval_note else None
        if stmt["reconciliation_status"] == "FLAGGED":
            if not override_flagged or not cleaned_note:
                raise FlaggedApprovalRequiresOverrideError(
                    "Flagged statements require override_flagged=True and a non-empty approval_note."
                )

        approved_at = datetime.now(timezone.utc).isoformat()
        rules = self.list_rules(active_only=True)
        uncat_id, income_id = self._get_fallback_category_ids()

        with self._conn:
            staged_rows = self._conn.execute(
                """
                SELECT * FROM staging_transactions
                WHERE statement_id = ?
                ORDER BY source_row_index ASC, id ASC
                """,
                (statement_id,),
            ).fetchall()

            active_rows = [r for r in staged_rows if r["review_status"] != "REJECTED"]
            rejected_count = len(staged_rows) - len(active_rows)

            to_insert: list[tuple[Any, ...]] = []
            for r in active_rows:
                cls_res = classify_transaction(
                    description=str(r["description"]),
                    bank_name=stmt.get("bank_name"),
                    reference=r["reference"],
                    statement_type=str(stmt["statement_type"]),
                    debit_minor=int(r["debit_minor"]),
                    credit_minor=int(r["credit_minor"]),
                    rules=rules,
                    uncategorized_category_id=uncat_id,
                    income_category_id=income_id,
                )
                to_insert.append(
                    (
                        int(r["id"]),
                        statement_id,
                        r["transaction_date"],
                        r["post_date"],
                        r["description"],
                        r["reference"],
                        int(r["debit_minor"]),
                        int(r["credit_minor"]),
                        int(r["signed_amount_minor"]),
                        r["running_balance_minor"],
                        int(r["page_number"]),
                        int(r["source_row_index"]),
                        r["raw_text_line"],
                        cls_res.category_id,
                        cls_res.entry_kind,
                        cls_res.merchant_normalized,
                        cls_res.matched_rule_id,
                        approved_at,
                    )
                )

            self._conn.executemany(
                """
                INSERT INTO transactions (
                    staging_transaction_id,
                    statement_id,
                    transaction_date,
                    post_date,
                    description,
                    reference,
                    debit_minor,
                    credit_minor,
                    signed_amount_minor,
                    running_balance_minor,
                    page_number,
                    source_row_index,
                    raw_text_line,
                    category_id,
                    entry_kind,
                    merchant_normalized,
                    matched_rule_id,
                    is_manual_override,
                    approved_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                to_insert,
            )

            self._conn.execute(
                """
                UPDATE staging_transactions
                SET review_status = 'APPROVED'
                WHERE statement_id = ? AND review_status != 'REJECTED'
                """,
                (statement_id,),
            )

            self._conn.execute(
                """
                UPDATE statements
                SET approval_status = 'APPROVED',
                    approved_at = ?,
                    approval_note = ?
                WHERE id = ?
                """,
                (approved_at, cleaned_note, statement_id),
            )

        updated_stmt = self.get_statement(statement_id)
        assert updated_stmt is not None
        return {
            "statement": updated_stmt,
            "committed_count": len(active_rows),
            "rejected_count": rejected_count,
        }

    def delete_unapproved_statement(self, statement_id: int) -> None:
        """Delete a non-approved staged statement and cascade-delete its staging rows."""
        stmt = self.get_statement(statement_id)
        if stmt is None:
            raise StatementNotFoundError(f"Statement {statement_id} not found.")
        if stmt["approval_status"] == "APPROVED":
            raise StatementAlreadyApprovedError(
                f"Statement {statement_id} is already approved and cannot be deleted."
            )
        with self._conn:
            self._conn.execute("DELETE FROM statements WHERE id = ?", (statement_id,))

    # --- Phase 3: Categories & Categorization Rules CRUD ---

    def list_categories(self) -> list[dict[str, Any]]:
        """List all categories with their current approved transaction counts."""
        rows = self._conn.execute(
            """
            SELECT
                c.*,
                (SELECT COUNT(*) FROM transactions t WHERE t.category_id = c.id) AS transaction_count
            FROM categories c
            ORDER BY c.is_spend DESC, c.name ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]

    def create_category(
        self,
        *,
        name: str,
        default_entry_kind: str = "EXPENSE",
        color_hex: str = "#0f766e",
        is_spend: bool = True,
        slug: str | None = None,
    ) -> dict[str, Any]:
        cleaned_name = name.strip()
        if not cleaned_name:
            raise ValueError("Category name cannot be empty.")
        if default_entry_kind not in ENTRY_KINDS:
            raise ValueError(f"Invalid default_entry_kind: {default_entry_kind!r}")
        resolved_slug = (
            _SLUG_CLEAN_RE.sub("_", (slug or cleaned_name).lower()).strip("_")
            or "custom_category"
        )
        try:
            with self._conn:
                cur = self._conn.execute(
                    """
                    INSERT INTO categories (slug, name, default_entry_kind, color_hex, is_spend, is_system)
                    VALUES (?, ?, ?, ?, ?, 0)
                    """,
                    (
                        resolved_slug,
                        cleaned_name,
                        default_entry_kind,
                        color_hex.strip(),
                        1 if is_spend else 0,
                    ),
                )
                cat_id = int(cur.lastrowid)
        except sqlite3.IntegrityError as exc:
            raise CategoryAlreadyExistsError(
                f"Category '{cleaned_name}' (slug '{resolved_slug}') already exists."
            ) from exc

        row = self._conn.execute(
            "SELECT c.*, 0 AS transaction_count FROM categories c WHERE c.id = ?",
            (cat_id,),
        ).fetchone()
        assert row is not None
        return dict(row)

    def list_rules(self, *, active_only: bool = False) -> list[dict[str, Any]]:
        where_sql = "WHERE r.is_active = 1" if active_only else ""
        rows = self._conn.execute(
            f"""
            SELECT
                r.*,
                c.name AS category_name,
                c.slug AS category_slug,
                c.color_hex AS category_color
            FROM categorization_rules r
            JOIN categories c ON c.id = r.category_id
            {where_sql}
            ORDER BY r.priority ASC, r.id ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]

    def get_rule(self, rule_id: int) -> dict[str, Any] | None:
        row = self._conn.execute(
            """
            SELECT
                r.*,
                c.name AS category_name,
                c.slug AS category_slug,
                c.color_hex AS category_color
            FROM categorization_rules r
            JOIN categories c ON c.id = r.category_id
            WHERE r.id = ?
            """,
            (rule_id,),
        ).fetchone()
        return dict(row) if row is not None else None

    def create_rule(
        self,
        *,
        name: str,
        priority: int,
        match_field: str,
        match_type: str,
        pattern: str,
        direction: str,
        category_id: int,
        entry_kind: str,
        merchant_normalized: str | None = None,
        bank_filter: str | None = None,
        is_active: bool = True,
    ) -> dict[str, Any]:
        validate_rule_pattern(match_type, pattern)
        if entry_kind not in ENTRY_KINDS:
            raise ValueError(f"Invalid entry_kind: {entry_kind!r}")
        cat = self._conn.execute(
            "SELECT 1 FROM categories WHERE id = ?", (category_id,)
        ).fetchone()
        if cat is None:
            raise CategoryNotFoundError(f"Category {category_id} not found.")

        now_iso = datetime.now(timezone.utc).isoformat()
        with self._conn:
            cur = self._conn.execute(
                """
                INSERT INTO categorization_rules (
                    name, priority, match_field, match_type, pattern,
                    direction, bank_filter, category_id, entry_kind,
                    merchant_normalized, is_active, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    name.strip(),
                    priority,
                    match_field,
                    match_type,
                    pattern.strip(),
                    direction,
                    bank_filter.strip() if bank_filter and bank_filter.strip() else None,
                    category_id,
                    entry_kind,
                    merchant_normalized.strip()
                    if merchant_normalized and merchant_normalized.strip()
                    else None,
                    1 if is_active else 0,
                    now_iso,
                ),
            )
            rule_id = int(cur.lastrowid)

        created = self.get_rule(rule_id)
        assert created is not None
        return created

    def update_rule(
        self,
        rule_id: int,
        *,
        name: Any = _UNSET,
        priority: Any = _UNSET,
        match_field: Any = _UNSET,
        match_type: Any = _UNSET,
        pattern: Any = _UNSET,
        direction: Any = _UNSET,
        bank_filter: Any = _UNSET,
        category_id: Any = _UNSET,
        entry_kind: Any = _UNSET,
        merchant_normalized: Any = _UNSET,
        is_active: Any = _UNSET,
    ) -> dict[str, Any]:
        existing = self.get_rule(rule_id)
        if existing is None:
            raise RuleNotFoundError(f"Rule {rule_id} not found.")

        new_name = str(name).strip() if name is not _UNSET and name is not None else existing["name"]
        new_priority = int(priority) if priority is not _UNSET and priority is not None else int(existing["priority"])
        new_field = str(match_field) if match_field is not _UNSET and match_field is not None else existing["match_field"]
        new_type = str(match_type) if match_type is not _UNSET and match_type is not None else existing["match_type"]
        new_pattern = str(pattern).strip() if pattern is not _UNSET and pattern is not None else existing["pattern"]
        new_dir = str(direction) if direction is not _UNSET and direction is not None else existing["direction"]
        new_cat_id = int(category_id) if category_id is not _UNSET and category_id is not None else int(existing["category_id"])
        new_kind = str(entry_kind) if entry_kind is not _UNSET and entry_kind is not None else existing["entry_kind"]

        validate_rule_pattern(new_type, new_pattern)
        if new_kind not in ENTRY_KINDS:
            raise ValueError(f"Invalid entry_kind: {new_kind!r}")
        if self._conn.execute("SELECT 1 FROM categories WHERE id = ?", (new_cat_id,)).fetchone() is None:
            raise CategoryNotFoundError(f"Category {new_cat_id} not found.")

        if bank_filter is _UNSET:
            new_bank = existing["bank_filter"]
        elif bank_filter is None or not str(bank_filter).strip():
            new_bank = None
        else:
            new_bank = str(bank_filter).strip()

        if merchant_normalized is _UNSET:
            new_merchant = existing["merchant_normalized"]
        elif merchant_normalized is None or not str(merchant_normalized).strip():
            new_merchant = None
        else:
            new_merchant = str(merchant_normalized).strip()

        new_active = (
            1 if bool(is_active) else 0
            if is_active is not _UNSET and is_active is not None
            else int(existing["is_active"])
        )

        with self._conn:
            self._conn.execute(
                """
                UPDATE categorization_rules
                SET name = ?, priority = ?, match_field = ?, match_type = ?,
                    pattern = ?, direction = ?, bank_filter = ?, category_id = ?,
                    entry_kind = ?, merchant_normalized = ?, is_active = ?
                WHERE id = ?
                """,
                (
                    new_name,
                    new_priority,
                    new_field,
                    new_type,
                    new_pattern,
                    new_dir,
                    new_bank,
                    new_cat_id,
                    new_kind,
                    new_merchant,
                    new_active,
                    rule_id,
                ),
            )

        updated = self.get_rule(rule_id)
        assert updated is not None
        return updated

    def delete_rule(self, rule_id: int) -> None:
        if self.get_rule(rule_id) is None:
            raise RuleNotFoundError(f"Rule {rule_id} not found.")
        with self._conn:
            self._conn.execute("DELETE FROM categorization_rules WHERE id = ?", (rule_id,))

    def reapply_rules_to_ledger(self) -> dict[str, int]:
        """Re-evaluate all active rules over approved transactions without manual overrides."""
        rules = self.list_rules(active_only=True)
        uncat_id, income_id = self._get_fallback_category_ids()

        rows = self._conn.execute(
            """
            SELECT
                t.id,
                t.description,
                t.reference,
                t.debit_minor,
                t.credit_minor,
                t.category_id,
                t.entry_kind,
                t.merchant_normalized,
                t.matched_rule_id,
                t.is_manual_override,
                s.bank_name,
                s.statement_type
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            """
        ).fetchall()

        evaluated = 0
        updated = 0
        skipped_manual = 0

        with self._conn:
            for r in rows:
                if int(r["is_manual_override"]) == 1:
                    skipped_manual += 1
                    continue
                evaluated += 1
                cls_res = classify_transaction(
                    description=str(r["description"]),
                    bank_name=r["bank_name"],
                    reference=r["reference"],
                    statement_type=str(r["statement_type"]),
                    debit_minor=int(r["debit_minor"]),
                    credit_minor=int(r["credit_minor"]),
                    rules=rules,
                    uncategorized_category_id=uncat_id,
                    income_category_id=income_id,
                )
                changed = (
                    r["category_id"] != cls_res.category_id
                    or r["entry_kind"] != cls_res.entry_kind
                    or r["merchant_normalized"] != cls_res.merchant_normalized
                    or r["matched_rule_id"] != cls_res.matched_rule_id
                )
                if changed:
                    updated += 1
                    self._conn.execute(
                        """
                        UPDATE transactions
                        SET category_id = ?,
                            entry_kind = ?,
                            merchant_normalized = ?,
                            matched_rule_id = ?
                        WHERE id = ?
                        """,
                        (
                            cls_res.category_id,
                            cls_res.entry_kind,
                            cls_res.merchant_normalized,
                            cls_res.matched_rule_id,
                            int(r["id"]),
                        ),
                    )

        return {
            "evaluated_count": evaluated,
            "updated_count": updated,
            "skipped_manual_count": skipped_manual,
        }

    def preview_rule(
        self,
        *,
        priority: int,
        match_field: str,
        match_type: str,
        pattern: str,
        direction: str,
        bank_filter: str | None,
        category_id: int,
        entry_kind: str,
        merchant_normalized: str | None = None,
        exclude_rule_id: int | None = None,
        sample_limit: int = 8,
    ) -> dict[str, Any]:
        """Dry-run a candidate rule against approved transactions without mutating the database."""
        validate_rule_pattern(match_type, pattern)
        if entry_kind not in ENTRY_KINDS:
            raise ValueError(f"Unsupported entry_kind: {entry_kind!r}")
        cat = self._conn.execute(
            "SELECT id, name FROM categories WHERE id = ?", (category_id,)
        ).fetchone()
        if cat is None:
            raise CategoryNotFoundError(f"Category {category_id} not found.")

        candidate_id = -1
        candidate_rule: dict[str, Any] = {
            "id": candidate_id,
            "priority": int(priority),
            "match_field": match_field,
            "match_type": match_type,
            "pattern": pattern.strip(),
            "direction": direction,
            "bank_filter": bank_filter.strip() if bank_filter and bank_filter.strip() else None,
            "category_id": category_id,
            "entry_kind": entry_kind,
            "merchant_normalized": (
                merchant_normalized.strip()
                if merchant_normalized and merchant_normalized.strip()
                else None
            ),
            "is_active": 1,
        }

        existing_rules = [
            r
            for r in self.list_rules(active_only=True)
            if exclude_rule_id is None or int(r["id"]) != int(exclude_rule_id)
        ]
        # Place candidate rule in effective priority order (new rules tie-break after lower existing IDs).
        simulated_rules = sorted(
            [*existing_rules, candidate_rule],
            key=lambda r: (
                int(r["priority"]),
                10**9 if int(r["id"]) == candidate_id else int(r["id"]),
            ),
        )
        uncat_id, income_id = self._get_fallback_category_ids()

        rows = self._conn.execute(
            """
            SELECT
                t.id,
                t.transaction_date,
                t.description,
                t.reference,
                t.debit_minor,
                t.credit_minor,
                t.category_id,
                t.entry_kind,
                t.is_manual_override,
                s.bank_name,
                s.statement_type,
                s.currency,
                s.currency_minor_units,
                COALESCE(c.name, 'Uncategorized') AS current_category_name
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            LEFT JOIN categories c ON c.id = t.category_id
            ORDER BY t.transaction_date DESC, t.id DESC
            """
        ).fetchall()

        match_count = 0
        would_change_count = 0
        protected_manual_count = 0
        shadowed_count = 0
        samples: list[dict[str, Any]] = []

        for r in rows:
            matched = rule_matches_transaction(
                candidate_rule,
                description=str(r["description"]),
                bank_name=r["bank_name"],
                reference=r["reference"],
                debit_minor=int(r["debit_minor"]),
                credit_minor=int(r["credit_minor"]),
            )
            if not matched:
                continue

            match_count += 1
            is_manual = int(r["is_manual_override"]) == 1
            would_change = False
            shadowed = False

            if is_manual:
                protected_manual_count += 1
            else:
                sim = classify_transaction(
                    description=str(r["description"]),
                    bank_name=r["bank_name"],
                    reference=r["reference"],
                    statement_type=str(r["statement_type"]),
                    debit_minor=int(r["debit_minor"]),
                    credit_minor=int(r["credit_minor"]),
                    rules=simulated_rules,
                    uncategorized_category_id=uncat_id,
                    income_category_id=income_id,
                )
                if sim.matched_rule_id != candidate_id:
                    shadowed = True
                    shadowed_count += 1
                elif (
                    r["category_id"] != category_id
                    or str(r["entry_kind"]) != entry_kind
                ):
                    would_change = True
                    would_change_count += 1

            if len(samples) < sample_limit:
                minor = int(r["currency_minor_units"])
                amt_minor = (
                    int(r["debit_minor"])
                    if int(r["debit_minor"]) > 0
                    else int(r["credit_minor"])
                )
                samples.append(
                    {
                        "transaction_id": int(r["id"]),
                        "transaction_date": str(r["transaction_date"]),
                        "bank_name": r["bank_name"],
                        "description": str(r["description"]),
                        "amount": format(minor_units_to_decimal(amt_minor, minor), "f"),
                        "currency": str(r["currency"]),
                        "current_category_name": str(r["current_category_name"]),
                        "proposed_category_name": str(cat["name"]),
                        "would_change": would_change,
                        "is_manual_override": is_manual,
                        "shadowed_by_higher_priority": shadowed,
                    }
                )

        return {
            "match_count": match_count,
            "would_change_count": would_change_count,
            "protected_manual_count": protected_manual_count,
            "shadowed_count": shadowed_count,
            "samples": samples,
        }

    def get_approved_transaction(self, tx_id: int) -> dict[str, Any] | None:
        row = self._conn.execute(
            """
            SELECT
                t.*,
                s.bank_name,
                s.account_number_masked,
                s.currency,
                s.currency_minor_units,
                s.statement_type,
                COALESCE(c.slug, 'uncategorized') AS category_slug,
                COALESCE(c.name, 'Uncategorized') AS category_name,
                COALESCE(c.color_hex, '#94a3b8') AS category_color
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            LEFT JOIN categories c ON c.id = t.category_id
            WHERE t.id = ?
            """,
            (tx_id,),
        ).fetchone()
        if row is None:
            return None
        return _decode_transaction_row(row, int(row["currency_minor_units"]))

    def override_transaction_category(
        self,
        tx_id: int,
        *,
        category_id: int | None = None,
        entry_kind: str | None = None,
        merchant_normalized: str | None = None,
        reset_to_rule: bool = False,
    ) -> dict[str, Any]:
        """Manually override an approved ledger transaction's category/entry_kind, or reset to auto-rules."""
        existing = self.get_approved_transaction(tx_id)
        if existing is None:
            raise TransactionNotFoundError(f"Ledger transaction {tx_id} not found.")

        if reset_to_rule:
            rules = self.list_rules(active_only=True)
            uncat_id, income_id = self._get_fallback_category_ids()
            cls_res = classify_transaction(
                description=str(existing["description"]),
                bank_name=existing.get("bank_name"),
                reference=existing.get("reference"),
                statement_type=str(existing["statement_type"]),
                debit_minor=int(existing["debit_minor"]),
                credit_minor=int(existing["credit_minor"]),
                rules=rules,
                uncategorized_category_id=uncat_id,
                income_category_id=income_id,
            )
            with self._conn:
                self._conn.execute(
                    """
                    UPDATE transactions
                    SET category_id = ?,
                        entry_kind = ?,
                        merchant_normalized = ?,
                        matched_rule_id = ?,
                        is_manual_override = 0
                    WHERE id = ?
                    """,
                    (
                        cls_res.category_id,
                        cls_res.entry_kind,
                        cls_res.merchant_normalized,
                        cls_res.matched_rule_id,
                        tx_id,
                    ),
                )
        else:
            new_cat_id = category_id if category_id is not None else existing["category_id"]
            if new_cat_id is None:
                raise ValueError("category_id is required when setting a manual override.")
            cat_row = self._conn.execute(
                "SELECT default_entry_kind FROM categories WHERE id = ?", (new_cat_id,)
            ).fetchone()
            if cat_row is None:
                raise CategoryNotFoundError(f"Category {new_cat_id} not found.")

            new_kind = entry_kind if entry_kind is not None else str(cat_row["default_entry_kind"])
            if new_kind not in ENTRY_KINDS:
                raise ValueError(f"Invalid entry_kind: {new_kind!r}")

            new_merchant = (
                merchant_normalized.strip()
                if merchant_normalized is not None and merchant_normalized.strip()
                else existing.get("merchant_normalized")
            )

            with self._conn:
                self._conn.execute(
                    """
                    UPDATE transactions
                    SET category_id = ?,
                        entry_kind = ?,
                        merchant_normalized = ?,
                        matched_rule_id = NULL,
                        is_manual_override = 1
                    WHERE id = ?
                    """,
                    (new_cat_id, new_kind, new_merchant, tx_id),
                )

        updated = self.get_approved_transaction(tx_id)
        assert updated is not None
        return updated

    def list_approved_transactions(
        self,
        *,
        statement_id: int | None = None,
        bank_name: str | None = None,
        category_id: int | None = None,
        entry_kind: str | None = None,
        uncategorized_only: bool = False,
        date_from: str | None = None,
        date_to: str | None = None,
        search: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        """Query the approved `transactions` ledger with exact Decimal summary totals."""
        clauses: list[str] = []
        params: list[Any] = []
        if statement_id is not None:
            clauses.append("t.statement_id = ?")
            params.append(statement_id)
        if bank_name:
            clauses.append("s.bank_name = ?")
            params.append(bank_name)
        if category_id is not None:
            clauses.append("t.category_id = ?")
            params.append(category_id)
        if entry_kind:
            clauses.append("t.entry_kind = ?")
            params.append(entry_kind)
        if uncategorized_only:
            clauses.append("COALESCE(c.slug, 'uncategorized') = 'uncategorized'")
        if date_from:
            clauses.append("t.transaction_date >= ?")
            params.append(normalize_date(date_from))
        if date_to:
            clauses.append("t.transaction_date <= ?")
            params.append(normalize_date(date_to))
        if search and search.strip():
            clauses.append(
                "(LOWER(t.description) LIKE ? OR LOWER(COALESCE(t.reference, '')) LIKE ? "
                "OR LOWER(COALESCE(t.merchant_normalized, '')) LIKE ?)"
            )
            like = f"%{search.strip().lower()}%"
            params.extend([like, like, like])

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        agg_rows = self._conn.execute(
            f"""
            SELECT
                s.currency_minor_units,
                COUNT(*) AS cnt,
                COALESCE(SUM(t.debit_minor), 0) AS sum_debit,
                COALESCE(SUM(t.credit_minor), 0) AS sum_credit,
                COALESCE(SUM(t.signed_amount_minor), 0) AS sum_signed,
                COALESCE(SUM(CASE WHEN t.entry_kind IN ('EXPENSE', 'FEE_INTEREST') THEN t.debit_minor ELSE 0 END), 0) AS sum_gross_spend,
                COALESCE(SUM(CASE WHEN t.entry_kind = 'REFUND' THEN t.credit_minor ELSE 0 END), 0) AS sum_refunds,
                COALESCE(SUM(CASE WHEN t.entry_kind = 'CARD_PAYMENT' THEN t.credit_minor ELSE 0 END), 0) AS sum_card_payments,
                COALESCE(SUM(CASE WHEN t.entry_kind IN ('REFUND', 'CASHBACK', 'INCOME') THEN t.credit_minor ELSE 0 END), 0) AS sum_refunds_credits
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            LEFT JOIN categories c ON c.id = t.category_id
            {where_sql}
            GROUP BY s.currency_minor_units
            """,
            params,
        ).fetchall()

        total_count = 0
        total_debits = Decimal("0.00")
        total_credits = Decimal("0.00")
        net_amount = Decimal("0.00")
        real_spend = Decimal("0.00")
        card_payments = Decimal("0.00")
        refunds_credits = Decimal("0.00")
        for r in agg_rows:
            minor = int(r["currency_minor_units"])
            total_count += int(r["cnt"])
            total_debits += minor_units_to_decimal(int(r["sum_debit"]), minor)
            total_credits += minor_units_to_decimal(int(r["sum_credit"]), minor)
            net_amount += minor_units_to_decimal(int(r["sum_signed"]), minor)
            real_spend += minor_units_to_decimal(
                int(r["sum_gross_spend"]) - int(r["sum_refunds"]), minor
            )
            card_payments += minor_units_to_decimal(int(r["sum_card_payments"]), minor)
            refunds_credits += minor_units_to_decimal(
                int(r["sum_refunds_credits"]), minor
            )

        rows = self._conn.execute(
            f"""
            SELECT
                t.*,
                s.bank_name,
                s.account_number_masked,
                s.currency,
                s.currency_minor_units,
                s.statement_type,
                COALESCE(c.slug, 'uncategorized') AS category_slug,
                COALESCE(c.name, 'Uncategorized') AS category_name,
                COALESCE(c.color_hex, '#94a3b8') AS category_color
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            LEFT JOIN categories c ON c.id = t.category_id
            {where_sql}
            ORDER BY t.transaction_date DESC, t.id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()

        items: list[dict[str, Any]] = []
        for row in rows:
            minor = int(row["currency_minor_units"])
            item = _decode_transaction_row(row, minor)
            items.append(item)

        return {
            "items": items,
            "total_count": total_count,
            "total_debits": total_debits,
            "total_credits": total_credits,
            "net_amount": net_amount,
            "real_spend": real_spend,
            "card_payments": card_payments,
            "refunds_credits": refunds_credits,
        }

    def count_approved_transactions(self) -> int:
        """Return row count in the approved `transactions` ledger."""
        row = self._conn.execute("SELECT COUNT(*) AS cnt FROM transactions").fetchone()
        return int(row["cnt"]) if row is not None else 0

    def get_column_types(self, table_name: str) -> dict[str, str]:
        """Inspect declared SQLite column types for schema verification."""
        allowed = {
            "statements",
            "staging_transactions",
            "transactions",
            "categories",
            "categorization_rules",
        }
        if table_name not in allowed:
            raise ValueError(f"Unknown table name: {table_name!r}")
        rows = self._conn.execute(f"PRAGMA table_info({table_name})").fetchall()
        return {str(row["name"]): str(row["type"]).upper() for row in rows}
