"""Emirates NBD (ENBD) Credit Card statement parser adapter."""

from __future__ import annotations

import re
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
    r"Card\s+Number\s*:\s*(\d{4}\s+XXXX\s+XXXX\s+\d{4}|[0-9X*\- ]{12,24})",
    re.IGNORECASE,
)
_PERIOD_RE = re.compile(
    r"(\d{1,2}-[A-Za-z]{3}-\d{2,4})\s+to\s+(\d{1,2}-[A-Za-z]{3}-\d{2,4})",
    re.IGNORECASE,
)
_CARDHOLDER_DIVIDER_RE = re.compile(
    r"^(?:Primary|Supplementary)\s+Card\s+Number\b|\b\d{4}\s+XXXX\s+XXXX\s+\d{4}\b",
    re.IGNORECASE,
)
_SUMMARY_AMOUNT_RE = re.compile(
    r"\d{1,3}(?:,\d{3})*\.\d{2}(?:\s*(?:CR|DR))?", re.IGNORECASE
)


def _is_mostly_ascii(text: str) -> bool:
    if not text:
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


class ENBDStatementParser(BaseStatementParser):
    """Adapter for Emirates NBD (ENBD) AED Credit Card e-statements."""

    name: str = "enbd_credit_card"

    def detect(self, first_page_text: str) -> bool:
        lower = first_page_text.lower()
        return "emirates nbd" in lower and "credit card statement" in lower

    def _extract_metadata(self, pdf: pdfplumber.PDF) -> StatementMetadata:
        p1_text = pdf.pages[0].extract_text() or ""

        card_match = _CARD_NO_RE.search(p1_text)
        account_masked = (
            re.sub(r"\s+", " ", card_match.group(1)).strip() if card_match else None
        )

        period_match = _PERIOD_RE.search(p1_text)
        if not period_match:
            raise StatementParseError(
                "Could not extract ENBD Statement Period from Page 1."
            )
        period_start = normalize_date(period_match.group(1), day_first=True)
        period_end = normalize_date(period_match.group(2), day_first=True)

        # STATEMENT SUMMARY appears on the final transaction page (page 1, 2, or 3+).
        opening_balance: Decimal | None = None
        closing_balance: Decimal | None = None

        for page in pdf.pages:
            page_text = page.extract_text() or ""
            if "STATEMENT SUMMARY" not in page_text.upper():
                continue
            words = [
                w
                for w in page.extract_words(keep_blank_chars=False, use_text_flow=False)
                if _is_mostly_ascii(w["text"])
            ]
            lines = _group_words_into_lines(words, y_tolerance=Decimal("3.0"))
            summary_idx: int | None = None
            for idx, ln in enumerate(lines):
                if "STATEMENT SUMMARY" in _line_text(ln).upper():
                    summary_idx = idx
                    break
            if summary_idx is not None:
                for ln in lines[summary_idx + 1 : summary_idx + 8]:
                    matches = _SUMMARY_AMOUNT_RE.findall(_line_text(ln))
                    if len(matches) >= 6:
                        opening_balance = _parse_liability_balance(matches[0])
                        # Index 4 is Total Payment Due (AED), which equals
                        # Previous Statement Due + Purchases/Charges - Payments/Credits
                        # even when an active IPP plan inflates Current Balance (index 5).
                        closing_balance = _parse_liability_balance(matches[4])
                        break
            if opening_balance is not None and closing_balance is not None:
                break

        if opening_balance is None or closing_balance is None:
            raise StatementParseError(
                "Could not extract ENBD Previous Statement Due and Current Balance."
            )

        return StatementMetadata(
            bank_name="Emirates NBD",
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
            if "Transaction Date" not in page_text or "Posting Date" not in page_text:
                continue

            words = [
                w
                for w in page.extract_words(keep_blank_chars=False, use_text_flow=False)
                if _coord(w["top"]) < Decimal("770") and _is_mostly_ascii(w["text"])
            ]
            lines = _group_words_into_lines(words, y_tolerance=Decimal("3.0"))

            in_table = False
            for ln in lines:
                full_line = _line_text(ln)
                if not full_line:
                    continue
                upper_line = full_line.upper()

                if "TRANSACTION DATE" in upper_line and "POSTING DATE" in upper_line:
                    in_table = True
                    continue

                if not in_table:
                    continue

                if "STATEMENT SUMMARY" in upper_line or "PLUS POINTS SUMMARY" in upper_line:
                    _flush()
                    stopped = True
                    break

                if _CARDHOLDER_DIVIDER_RE.search(full_line):
                    _flush()
                    continue

                date_tokens: list[str] = []
                post_tokens: list[str] = []
                desc_tokens: list[str] = []
                amt_tokens: list[str] = []

                for w in ln:
                    wx0 = _coord(w["x0"])
                    tok = w["text"].strip()
                    if wx0 < Decimal("125"):
                        date_tokens.append(tok)
                    elif wx0 < Decimal("195"):
                        post_tokens.append(tok)
                    elif wx0 < Decimal("495"):
                        desc_tokens.append(tok)
                    else:
                        amt_tokens.append(tok)

                date_str = " ".join(date_tokens).strip()
                post_str = " ".join(post_tokens).strip()
                desc_str = " ".join(desc_tokens).strip()
                amt_str = " ".join(amt_tokens).strip()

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
