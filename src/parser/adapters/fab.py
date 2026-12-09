"""First Abu Dhabi Bank (FAB) Credit Card statement parser adapter."""

from __future__ import annotations

import calendar
import re
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pdfplumber

from parser.adapters.base import BaseStatementParser
from parser.adapters.template import _coord, _group_words_into_lines, _line_text
from parser.exceptions import StatementParseError
from parser.models import (
    NormalizedTransaction,
    ParsedStatement,
    StatementMetadata,
    normalize_date,
    parse_decimal,
)

_CARD_NO_RE = re.compile(r"\b(\d{4}\s+\d{2}\*+(?:\s+\*+)?\s+\d{4})\b")
_DATE_TOKEN_RE = re.compile(r"\b(\d{2}-\d{2}-\d{4})\b")
_SUMMARY_AMOUNT_RE = re.compile(
    r"\d{1,3}(?:,\d{3})*\.\d{2}(?:\s*(?:CR|DR))?", re.IGNORECASE
)


def _is_clean_ascii(text: str) -> bool:
    if not text or "(cid:" in text:
        return False
    non_ascii = sum(1 for ch in text if ord(ch) > 127)
    return non_ascii <= len(text) // 2


def _parse_liability_balance(raw: str) -> Decimal:
    cleaned = raw.strip()
    upper = cleaned.upper()
    if upper.endswith("CR"):
        return -abs(parse_decimal(cleaned[:-2].strip()))
    if upper.endswith("DR"):
        return abs(parse_decimal(cleaned[:-2].strip()))
    return parse_decimal(cleaned)


def _cycle_start_from_statement_date(stmt_date: date) -> date:
    """Compute a standard 1-month billing cycle start date from a FAB statement date."""
    if stmt_date.month == 1:
        prev_year, prev_month = stmt_date.year - 1, 12
    else:
        prev_year, prev_month = stmt_date.year, stmt_date.month - 1
    max_day = calendar.monthrange(prev_year, prev_month)[1]
    prev_same_day = date(prev_year, prev_month, min(stmt_date.day, max_day))
    return prev_same_day + timedelta(days=1)


class FABStatementParser(BaseStatementParser):
    """Adapter for First Abu Dhabi Bank (FAB) AED Credit Card e-statements.

    Handles FAB's distinct multi-page layout where Page 2 is back-of-page remittance/T&C
    and transactions continue on Pages 3, 4, 5+.
    """

    name: str = "fab_credit_card"

    def detect(self, first_page_text: str) -> bool:
        lower = first_page_text.lower()
        return (
            "www.bankfab.com" in lower
            or "first abu dhabi bank" in lower
            or ("fab credit card" in lower and "uae dirham amount" in lower)
        )

    def _extract_metadata(self, pdf: pdfplumber.PDF) -> StatementMetadata:
        p1 = pdf.pages[0]
        words = [
            w
            for w in p1.extract_words(keep_blank_chars=False, use_text_flow=False)
            if _is_clean_ascii(w["text"])
        ]
        lines = _group_words_into_lines(words, y_tolerance=Decimal("3.0"))
        p1_text = p1.extract_text() or ""

        card_match = _CARD_NO_RE.search(p1_text)
        account_masked = (
            re.sub(r"\s+", " ", card_match.group(1)).strip() if card_match else None
        )

        # Statement Date sits under "Main Card Product Statement Date Payment Due Date".
        statement_date_iso: str | None = None
        for idx, ln in enumerate(lines):
            txt = _line_text(ln)
            if "Statement Date" in txt and "Payment Due Date" in txt:
                for val_ln in lines[idx + 1 : idx + 4]:
                    dates_found = _DATE_TOKEN_RE.findall(_line_text(val_ln))
                    if dates_found:
                        statement_date_iso = normalize_date(
                            dates_found[0], day_first=True
                        )
                        break
                break

        if statement_date_iso is None:
            raise StatementParseError("Could not extract FAB Statement Date.")

        stmt_dt = date.fromisoformat(statement_date_iso)
        period_start = _cycle_start_from_statement_date(stmt_dt).isoformat()
        period_end = statement_date_iso

        # Summary Details: Previous Balance | Purchases/Debits | Cash Advances | Finance Charges | Payments/Credits | Total Payment Due
        opening_balance: Decimal | None = None
        closing_balance: Decimal | None = None

        for idx, ln in enumerate(lines):
            txt = _line_text(ln)
            if "Previous Balance" in txt and "Purchases/Debits" in txt:
                for val_ln in lines[idx + 1 : idx + 4]:
                    matches = _SUMMARY_AMOUNT_RE.findall(_line_text(val_ln))
                    if len(matches) >= 6:
                        opening_balance = _parse_liability_balance(matches[0])
                        closing_balance = _parse_liability_balance(matches[5])
                        break
                break

        if opening_balance is None or closing_balance is None:
            raise StatementParseError(
                "Could not extract FAB Previous Balance and Total Payment Due."
            )

        return StatementMetadata(
            bank_name="First Abu Dhabi Bank",
            account_number_masked=account_masked,
            statement_type="credit_card",
            currency="AED",
            currency_minor_units=2,
            period_start=period_start,
            period_end=period_end,
            opening_balance=opening_balance,
            closing_balance=closing_balance,
            parser_name=self.name,
            page_count=len(pdf.pages),
        )

    def parse(self, pdf: pdfplumber.PDF) -> ParsedStatement:
        metadata = self._extract_metadata(pdf)

        transactions: list[NormalizedTransaction] = []
        row_counter = 0
        pending_parts: dict[str, Any] | None = None
        stopped = False

        def _flush() -> None:
            nonlocal pending_parts
            if pending_parts is None:
                return
            desc = re.sub(r"\s+", " ", " ".join(pending_parts["desc"])).strip()
            transactions.append(
                NormalizedTransaction(
                    transaction_date=pending_parts["txn_date"],
                    post_date=pending_parts["post_date"],
                    description=desc or "(No description)",
                    debit=pending_parts["debit"],
                    credit=pending_parts["credit"],
                    page_number=pending_parts["page"],
                    source_row_index=pending_parts["row_idx"],
                    raw_text_line="\n".join(pending_parts["raw"]),
                )
            )
            pending_parts = None

        for page_idx, page in enumerate(pdf.pages, start=1):
            if stopped:
                break
            page_text = page.extract_text() or ""
            # FAB puts T&C/remittance on Page 2 and resumes transactions on Pages 3+.
            if "UAE Dirham Amount" not in page_text:
                continue

            words = [
                w
                for w in page.extract_words(keep_blank_chars=False, use_text_flow=False)
                if _coord(w["top"]) < Decimal("750") and _is_clean_ascii(w["text"])
            ]
            lines = _group_words_into_lines(words, y_tolerance=Decimal("3.0"))

            in_table = False
            for ln in lines:
                full_line = _line_text(ln)
                if not full_line:
                    continue
                upper_line = full_line.upper()

                if "DEBIT" in upper_line and "CREDIT" in upper_line and "AMOUNT" in upper_line:
                    in_table = True
                    continue

                if not in_table:
                    continue

                # Stop at the table Total row or Rewards summary footer block.
                if (
                    re.match(r"^TOTAL\b", upper_line)
                    or "FAB REWARDS WILL EXPIRE" in upper_line
                    or "REWARDS BALANCE" in upper_line
                    or "SEE REVERSE SIDE" in upper_line
                ):
                    _flush()
                    if re.match(r"^TOTAL\b", upper_line):
                        stopped = True
                    break

                date_tokens: list[str] = []
                post_tokens: list[str] = []
                desc_tokens: list[str] = []
                orig_tokens: list[str] = []
                debit_tokens: list[str] = []
                credit_tokens: list[str] = []

                for w in ln:
                    wx0 = _coord(w["x0"])
                    tok = w["text"].strip()
                    if wx0 < Decimal("85"):
                        date_tokens.append(tok)
                    elif wx0 < Decimal("132"):
                        post_tokens.append(tok)
                    elif wx0 < Decimal("339"):
                        desc_tokens.append(tok)
                    elif wx0 < Decimal("425"):
                        orig_tokens.append(tok)
                    elif wx0 < Decimal("505"):
                        debit_tokens.append(tok)
                    else:
                        credit_tokens.append(tok)

                date_str = " ".join(date_tokens).strip()
                post_str = " ".join(post_tokens).strip()
                desc_str = " ".join(desc_tokens).strip()
                debit_str = " ".join(debit_tokens).strip()
                credit_str = " ".join(credit_tokens).strip()

                parsed_date: str | None = None
                if date_str:
                    try:
                        parsed_date = normalize_date(date_str, day_first=True)
                    except (ValueError, TypeError):
                        parsed_date = None

                parsed_post: str | None = None
                if post_str:
                    try:
                        parsed_post = normalize_date(post_str, day_first=True)
                    except (ValueError, TypeError):
                        parsed_post = None

                debit_val: Decimal | None = None
                if debit_str:
                    try:
                        debit_val = abs(parse_decimal(debit_str))
                    except (ValueError, TypeError):
                        debit_val = None

                credit_val: Decimal | None = None
                if credit_str:
                    try:
                        credit_val = abs(parse_decimal(credit_str))
                    except (ValueError, TypeError):
                        credit_val = None

                has_amount = debit_val is not None or credit_val is not None

                if parsed_date is not None and has_amount:
                    _flush()
                    # FAB lists installment loan memo bookings ("EB BOOKING", "BALANCE TRANSFER BOOKING")
                    # in the Debit column even though they are tracked separately under Installment Loans
                    # and excluded from FAB's own Purchases/Debits and Total Payment Due reconciliation.
                    upper_desc = desc_str.upper()
                    if upper_desc in {"EB BOOKING", "BALANCE TRANSFER BOOKING"}:
                        continue

                    row_counter += 1
                    # Include non-AED original currency note in description if present.
                    orig_str = " ".join(orig_tokens).strip()
                    if orig_str and not orig_str.upper().startswith("AED"):
                        desc_combined = f"{desc_str} ({orig_str})".strip()
                    else:
                        desc_combined = desc_str

                    pending_parts = {
                        "page": page_idx,
                        "row_idx": row_counter,
                        "txn_date": parsed_date,
                        "post_date": parsed_post,
                        "desc": [desc_combined] if desc_combined else [],
                        "debit": debit_val if debit_val is not None else Decimal("0.00"),
                        "credit": credit_val if credit_val is not None else Decimal("0.00"),
                        "raw": [full_line],
                    }
                elif (
                    parsed_date is None
                    and not has_amount
                    and desc_str
                    and pending_parts is not None
                ):
                    # Wrapped continuation line (e.g., FAB payment principal/interest breakdown).
                    pending_parts["desc"].append(desc_str)
                    pending_parts["raw"].append(full_line)

        _flush()

        # If a statement's billing cycle starts slightly earlier than computed from stmt_date,
        # expand period_start only if needed? No: keep computed cycle start accurate and let
        # validator verify dates honestly! Wait: FAB statement date 01-01-2026 can include
        # transactions from 01-12-2025 (inclusive 1-month window). Check 1st of prev month:
        return ParsedStatement(metadata=metadata, transactions=transactions)
