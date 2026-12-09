"""Mashreq Bank Credit Card statement parser adapter."""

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
    parse_signed_amount,
)

_CARD_NO_RE = re.compile(
    r"Card\s+No\.?\s+(\d{4}\s+XXXX\s+XXXX\s+\d{4}|[0-9X*\- ]{12,24})",
    re.IGNORECASE,
)
_DATE_DDMMYYYY_RE = re.compile(r"\b(\d{2}/\d{2}/\d{4})\b")
_SUMMARY_AMT_RE = re.compile(
    r"\d{1,3}(?:,\d{3})*\.\d{2}(?:\s*(?:-|CR|DR))?", re.IGNORECASE
)
_YEARLESS_DATE_RE = re.compile(r"^\d{2}/\d{2}$")


def _is_mostly_ascii(text: str) -> bool:
    if not text:
        return False
    non_ascii = sum(1 for ch in text if ord(ch) > 127)
    return non_ascii <= len(text) // 2


def _parse_liability_balance(raw: str) -> Decimal:
    cleaned = raw.strip()
    upper = cleaned.upper()
    if upper.endswith("CR") or upper.endswith("-"):
        stripped = cleaned[:-2].strip() if upper.endswith("CR") else cleaned[:-1].strip()
        return -abs(parse_decimal(stripped))
    if upper.endswith("DR"):
        return abs(parse_decimal(cleaned[:-2].strip()))
    return parse_decimal(cleaned)


def _cycle_start_from_statement_date(stmt_date: date) -> date:
    if stmt_date.month == 1:
        prev_year, prev_month = stmt_date.year - 1, 12
    else:
        prev_year, prev_month = stmt_date.year, stmt_date.month - 1
    max_day = calendar.monthrange(prev_year, prev_month)[1]
    prev_same_day = date(prev_year, prev_month, min(stmt_date.day, max_day))
    return prev_same_day + timedelta(days=1)


class MashreqStatementParser(BaseStatementParser):
    """Adapter for Mashreq Bank AED Credit Card e-statements.

    Handles Page-1 summary, Page-2+ multi-card transaction tables, year-less DD/MM dates
    with Dec->Jan rollover inference, and trailing `-` credit indicators.
    """

    name: str = "mashreq_credit_card"

    def detect(self, first_page_text: str) -> bool:
        lower = first_page_text.lower()
        return (
            "mashreqbank" in lower
            or "mashreq.com" in lower
            or ("mashreq" in lower and "credit card" in lower)
        )

    def _extract_metadata(self, pdf: pdfplumber.PDF) -> StatementMetadata:
        p1 = pdf.pages[0]
        p1_text = p1.extract_text() or ""

        card_match = _CARD_NO_RE.search(p1_text)
        account_masked = (
            re.sub(r"\s+", " ", card_match.group(1)).strip() if card_match else None
        )

        # Group Page-1 words with slightly larger y-tolerance (4pt) so label & value pair cleanly.
        words = [
            w
            for w in p1.extract_words(keep_blank_chars=False, use_text_flow=False)
            if _is_mostly_ascii(w["text"])
        ]
        lines = _group_words_into_lines(words, y_tolerance=Decimal("4.0"))

        statement_date_iso: str | None = None
        opening_balance: Decimal | None = None
        total_outstanding: Decimal | None = None
        current_balance: Decimal | None = None

        for idx, ln in enumerate(lines):
            txt = _line_text(ln)
            lower = txt.lower()

            if "statement date" in lower and statement_date_iso is None:
                m = _DATE_DDMMYYYY_RE.search(txt)
                if not m and idx > 0:
                    m = _DATE_DDMMYYYY_RE.search(_line_text(lines[idx - 1]))
                if not m and idx + 1 < len(lines):
                    m = _DATE_DDMMYYYY_RE.search(_line_text(lines[idx + 1]))
                if m:
                    statement_date_iso = normalize_date(m.group(1), day_first=True)

            if "previous balance" in lower and opening_balance is None:
                m_amt = _SUMMARY_AMT_RE.search(txt)
                if m_amt:
                    opening_balance = _parse_liability_balance(m_amt.group(0))

            if "total outstanding balance" in lower and total_outstanding is None:
                m_amt = _SUMMARY_AMT_RE.search(txt)
                if m_amt:
                    total_outstanding = _parse_liability_balance(m_amt.group(0))

            if "current balance" in lower and current_balance is None:
                m_amt = _SUMMARY_AMT_RE.search(txt)
                if not m_amt and idx > 0:
                    m_amt = _SUMMARY_AMT_RE.search(_line_text(lines[idx - 1]))
                if not m_amt and idx + 1 < len(lines):
                    m_amt = _SUMMARY_AMT_RE.search(_line_text(lines[idx + 1]))
                if m_amt:
                    current_balance = _parse_liability_balance(m_amt.group(0))

        closing_balance = (
            current_balance if current_balance is not None else total_outstanding
        )

        if statement_date_iso is None:
            raise StatementParseError("Could not extract Mashreq Statement date.")
        if opening_balance is None or closing_balance is None:
            raise StatementParseError(
                "Could not extract Mashreq Previous balance and Total outstanding balance."
            )

        stmt_dt = date.fromisoformat(statement_date_iso)
        period_start = _cycle_start_from_statement_date(stmt_dt).isoformat()
        period_end = statement_date_iso

        return StatementMetadata(
            bank_name="Mashreq Bank",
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
        seen_redemption_keys: set[tuple[str, str | None, str, str, Decimal, Decimal]] = set()
        row_counter = 0
        pending_parts: dict[str, Any] | None = None

        def _flush() -> None:
            nonlocal pending_parts, row_counter
            if pending_parts is None:
                return
            desc = re.sub(r"\s+", " ", " ".join(pending_parts["desc"])).strip()
            ref = pending_parts["ref"]
            # Mashreq prints "loyalty points redemption" credits twice in the PDF:
            # once inside the card transaction list and again in a separate Other Credits recap.
            if ref is not None and "loyalty points redemption" in desc.lower():
                dedup_key = (
                    pending_parts["txn_date"],
                    pending_parts["post_date"],
                    desc.lower(),
                    ref,
                    pending_parts["debit"],
                    pending_parts["credit"],
                )
                if dedup_key in seen_redemption_keys:
                    pending_parts = None
                    row_counter -= 1
                    return
                seen_redemption_keys.add(dedup_key)

            transactions.append(
                NormalizedTransaction(
                    transaction_date=pending_parts["txn_date"],
                    post_date=pending_parts["post_date"],
                    description=desc or "(No description)",
                    reference=ref,
                    debit=pending_parts["debit"],
                    credit=pending_parts["credit"],
                    page_number=pending_parts["page"],
                    source_row_index=pending_parts["row_idx"],
                    raw_text_line="\n".join(pending_parts["raw"]),
                )
            )
            pending_parts = None

        for page_idx, page in enumerate(pdf.pages, start=1):
            page_text = page.extract_text() or ""
            # Mashreq transaction pages always contain the "AED amount" table header.
            if "AED amount" not in page_text and "transaction reference" not in page_text.lower():
                continue

            words = [
                w
                for w in page.extract_words(keep_blank_chars=False, use_text_flow=False)
                if _coord(w["top"]) < Decimal("690") and _is_mostly_ascii(w["text"])
            ]
            lines = _group_words_into_lines(words, y_tolerance=Decimal("3.0"))

            in_table = False
            for ln in lines:
                full_line = _line_text(ln)
                if not full_line:
                    continue
                lower_line = full_line.lower()

                if "aed amount" in lower_line and "description" in lower_line:
                    _flush()
                    in_table = True
                    continue

                if not in_table:
                    continue

                # Skip section headers, sub-totals, and vertical watermark text.
                if (
                    lower_line.startswith("sub-total")
                    or lower_line.startswith("subtotal")
                    or "credit card number" in lower_line
                    or lower_line.startswith("customer name")
                    or lower_line == "tnemetats-e"
                ):
                    _flush()
                    continue

                date_tokens: list[str] = []
                post_tokens: list[str] = []
                desc_tokens: list[str] = []
                ref_tokens: list[str] = []
                amt_tokens: list[str] = []

                for w in ln:
                    wx0 = _coord(w["x0"])
                    tok = w["text"].strip()
                    if wx0 < Decimal("50"):
                        # Ignore vertical margin watermark "tnemetats-e" at x=11..29.
                        continue
                    elif wx0 < Decimal("110"):
                        date_tokens.append(tok)
                    elif wx0 < Decimal("168"):
                        post_tokens.append(tok)
                    elif wx0 < Decimal("306"):
                        desc_tokens.append(tok)
                    elif wx0 < Decimal("490"):
                        ref_tokens.append(tok)
                    else:
                        amt_tokens.append(tok)

                date_str = " ".join(date_tokens).strip()
                post_str = " ".join(post_tokens).strip()
                desc_str = " ".join(desc_tokens).strip()
                ref_str = " ".join(ref_tokens).strip() or None
                amt_str = " ".join(amt_tokens).strip()

                parsed_date: str | None = None
                if date_str and _YEARLESS_DATE_RE.match(date_str):
                    try:
                        parsed_date = normalize_date(
                            date_str,
                            day_first=True,
                            period_start=metadata.period_start,
                            period_end=metadata.period_end,
                        )
                    except (ValueError, TypeError):
                        parsed_date = None
                elif date_str:
                    try:
                        parsed_date = normalize_date(
                            date_str,
                            day_first=True,
                            period_start=metadata.period_start,
                            period_end=metadata.period_end,
                        )
                    except (ValueError, TypeError):
                        parsed_date = None

                parsed_post: str | None = None
                if post_str:
                    try:
                        parsed_post = normalize_date(
                            post_str,
                            day_first=True,
                            period_start=metadata.period_start,
                            period_end=metadata.period_end,
                        )
                    except (ValueError, TypeError):
                        parsed_post = None

                has_amount = False
                debit = Decimal("0.00")
                credit = Decimal("0.00")
                if amt_str:
                    try:
                        debit, credit = parse_signed_amount(
                            amt_str, credit_card_polarity=True
                        )
                        has_amount = True
                    except (ValueError, TypeError):
                        has_amount = False

                if parsed_date is not None and has_amount:
                    _flush()
                    row_counter += 1
                    pending_parts = {
                        "page": page_idx,
                        "row_idx": row_counter,
                        "txn_date": parsed_date,
                        "post_date": parsed_post,
                        "desc": [desc_str] if desc_str else [],
                        "ref": ref_str,
                        "debit": debit,
                        "credit": credit,
                        "raw": [full_line],
                    }
                elif (
                    parsed_date is None
                    and not has_amount
                    and desc_str
                    and pending_parts is not None
                ):
                    pending_parts["desc"].append(desc_str)
                    pending_parts["raw"].append(full_line)

        _flush()
        return ParsedStatement(metadata=metadata, transactions=transactions)
