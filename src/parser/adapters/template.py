"""Declarative bank/credit-card template configuration and coordinate-aware parser engine."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

import pdfplumber
from pydantic import BaseModel, ConfigDict, Field

from parser.adapters.base import BaseStatementParser
from parser.exceptions import StatementParseError
from parser.models import (
    DecimalFormat,
    NormalizedTransaction,
    ParsedStatement,
    StatementMetadata,
    StatementType,
    StrictMoneyDecimal,
    normalize_date,
    parse_decimal,
    parse_signed_amount,
)

_DEFAULT_FOOTER_PATTERNS: tuple[str, ...] = (
    r"^page\s+\d+\s+of\s+\d+$",
    r"^continued\s+on\s+(?:next\s+)?page",
    r"^confidential\b",
    r"^member\s+fdic\b",
    r"^this\s+is\s+a\s+computer[- ]generated\s+statement",
    r"^please\s+report\s+any\s+discrepancies",
)

_DEFAULT_SUMMARY_PATTERNS: tuple[str, ...] = (
    r"^\s*opening\s+balance\b",
    r"^\s*previous\s+balance\b",
    r"^\s*closing\s+balance\b",
    r"^\s*new\s+balance\b",
    r"^\s*balance\s+(?:brought|carried)\s+forward\b",
    r"^\s*(?:sub)?totals?\b",
    r"^\s*end\s+of\s+statement\b",
)

_DEFAULT_HEADER_KEYWORDS: dict[str, tuple[str, ...]] = {
    "date": ("date", "txn date", "trans date", "transaction date", "value date"),
    "post_date": ("post date", "posting date", "posted date"),
    "reference": (
        "ref",
        "reference",
        "ref no",
        "reference no",
        "ref number",
        "cheque no",
        "check no",
    ),
    "description": (
        "description",
        "details",
        "particulars",
        "narration",
        "merchant",
        "transaction details",
    ),
    "debit": (
        "debit",
        "debits",
        "withdrawal",
        "withdrawals",
        "dr",
        "paid out",
        "money out",
    ),
    "credit": (
        "credit",
        "credits",
        "deposit",
        "deposits",
        "cr",
        "paid in",
        "money in",
    ),
    "amount": ("amount", "value", "billed amount", "amount aed", "aed amount"),
    "balance": ("balance", "running balance"),
}

_NUMERIC_ROLES = frozenset({"debit", "credit", "amount", "balance"})

# Matches US/UK (1,234.56), Indian (1,23,456.78), and European (1.234,56 / 45,67) amounts.
_AMOUNT_TOKEN_RE = re.compile(
    r"^[+\-(]?"
    r"(?:USD|EUR|GBP|AED|CAD|AUD|CHF|JPY|INR|SAR|QAR|KWD|BHD|OMR|SGD|HKD|[$€£¥₹])?\s*"
    r"(?:"
    r"\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?"
    r"|\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d{1,4})?"
    r"|\d{1,3}(?:\.\d{3})+(?:,\d{1,4})?"
    r"|\d+(?:[.,]\d{1,4})?"
    r")"
    r"[)\-]?"
    r"(?:\s*(?:DR|CR|USD|EUR|GBP|AED|INR|SAR))?$",
    re.IGNORECASE,
)
_EMPTY_PLACEHOLDER_RE = re.compile(r"^[-—–]+$")
_SIGN_SUFFIX_TOKENS = frozenset({"CR", "DR"})

_DEFAULT_METADATA_PATTERNS: dict[str, str] = {
    "bank_name": r"Bank(?:\s+Name)?\s*[:]\s*([^\n]+)",
    "account_number": r"(?:Account|Card)(?:\s+Number|\s+No\.?)?\s*[:#]\s*([A-Za-z0-9*X\-]+)",
    "currency": r"Currency\s*[:]\s*([A-Z]{3})\b",
    "period": (
        r"(?:Statement|Billing)\s+(?:Period|Cycle)\s*[:]\s*"
        r"([A-Za-z0-9,./\- ]+?)\s+(?:to|through|–|-)\s+"
        r"(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/.]\d{2}[-/.]\d{2,4}"
        r"|\d{1,2}[ \-][A-Za-z]{3,9}[ \-]\d{2,4}"
        r"|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4})"
    ),
    "opening_balance": r"(?:Opening|Previous)\s+Balance\s*[:]\s*([^\n]+)",
    "closing_balance": r"(?:Closing|New|Current)\s+Balance\s*[:]\s*([^\n]+)",
}


class BankTemplateConfig(BaseModel):
    """Declarative configuration for a bank or credit-card PDF statement template."""

    model_config = ConfigDict(frozen=True)

    name: str = Field(min_length=1)
    detect_patterns: list[str] = Field(default_factory=list)
    detect_any_patterns: list[str] = Field(default_factory=list)
    statement_type: StatementType = "checking"
    currency: str = Field(default="USD", min_length=3, max_length=3)
    currency_minor_units: int = Field(default=2, ge=0, le=4)
    day_first: bool = True
    decimal_format: DecimalFormat = "auto"
    credit_card_polarity: bool | None = None
    header_margin_pt: StrictMoneyDecimal = Decimal("50")
    footer_margin_pt: StrictMoneyDecimal = Decimal("55")
    line_tolerance_pt: StrictMoneyDecimal = Decimal("3.0")
    column_x_ranges: dict[str, tuple[StrictMoneyDecimal, StrictMoneyDecimal]] | None = None
    header_aliases: dict[str, list[str]] = Field(default_factory=dict)
    extra_footer_patterns: list[str] = Field(default_factory=list)
    extra_summary_patterns: list[str] = Field(default_factory=list)
    metadata_patterns: dict[str, str] = Field(default_factory=dict)

    @property
    def effective_credit_card_polarity(self) -> bool:
        if self.credit_card_polarity is not None:
            return self.credit_card_polarity
        return self.statement_type == "credit_card"


@dataclass(frozen=True)
class _ColumnSpec:
    role: str
    x0: Decimal
    x1: Decimal


@dataclass
class _PendingTransaction:
    page_number: int
    source_row_index: int
    transaction_date: str
    post_date: str | None
    reference: str | None
    description_parts: list[str]
    debit: Decimal
    credit: Decimal
    running_balance: Decimal | None
    raw_lines: list[str] = field(default_factory=list)


def _coord(raw_value: Any) -> Decimal:
    """Convert pdfplumber numeric layout coordinates to Decimal without using float."""
    return Decimal(str(raw_value))


def _group_words_into_lines(
    words: list[dict[str, Any]],
    *,
    y_tolerance: Decimal = Decimal("3.0"),
) -> list[list[dict[str, Any]]]:
    """Group extracted words into visual horizontal lines sorted top-to-bottom, left-to-right."""
    if not words:
        return []

    sorted_words = sorted(words, key=lambda w: (_coord(w["top"]), _coord(w["x0"])))
    lines: list[list[dict[str, Any]]] = []
    current_line: list[dict[str, Any]] = [sorted_words[0]]
    anchor_top = _coord(sorted_words[0]["top"])

    for word in sorted_words[1:]:
        word_top = _coord(word["top"])
        if abs(word_top - anchor_top) <= y_tolerance:
            current_line.append(word)
        else:
            current_line.sort(key=lambda w: _coord(w["x0"]))
            lines.append(current_line)
            current_line = [word]
            anchor_top = word_top

    current_line.sort(key=lambda w: _coord(w["x0"]))
    lines.append(current_line)
    return lines


def _line_text(line: list[dict[str, Any]]) -> str:
    return " ".join(w["text"] for w in line).strip()


def _looks_like_amount_token(text: str) -> bool:
    stripped = text.strip()
    if _EMPTY_PLACEHOLDER_RE.match(stripped):
        return False
    return bool(_AMOUNT_TOKEN_RE.match(stripped))


def _is_numeric_col_token(text: str) -> bool:
    stripped = text.strip()
    return (
        _looks_like_amount_token(stripped)
        or stripped.upper() in _SIGN_SUFFIX_TOKENS
        or bool(_EMPTY_PLACEHOLDER_RE.match(stripped))
    )


def _extract_first_amount_token(raw_tail: str) -> str:
    """Extract the leading monetary token (plus optional trailing CR/DR) from a metadata line."""
    tokens = raw_tail.strip().split()
    if not tokens:
        return ""
    if len(tokens) >= 2 and tokens[1].upper() in _SIGN_SUFFIX_TOKENS:
        return f"{tokens[0]} {tokens[1]}"
    return tokens[0]


def _is_carryover_page_break_duplicate(
    prev: NormalizedTransaction,
    candidate: NormalizedTransaction,
) -> bool:
    """Return True iff candidate is provably a running-balance-identical page-break repeat."""
    if candidate.page_number != prev.page_number + 1:
        return False
    if prev.running_balance is None or candidate.running_balance is None:
        return False
    if prev.debit == Decimal("0.00") and prev.credit == Decimal("0.00"):
        return False
    return (
        candidate.transaction_date == prev.transaction_date
        and candidate.debit == prev.debit
        and candidate.credit == prev.credit
        and candidate.running_balance == prev.running_balance
        and candidate.description.lower() == prev.description.lower()
    )


class TemplateStatementParser(BaseStatementParser):
    """Coordinate-aware PDF statement parser driven by a declarative BankTemplateConfig."""

    def __init__(self, config: BankTemplateConfig) -> None:
        self.config = config
        self.name = config.name
        self._detect_all = [
            re.compile(pat, re.IGNORECASE) for pat in config.detect_patterns
        ]
        self._detect_any = [
            re.compile(pat, re.IGNORECASE) for pat in config.detect_any_patterns
        ]
        self._footer_patterns = tuple(
            re.compile(p, re.IGNORECASE)
            for p in (*_DEFAULT_FOOTER_PATTERNS, *config.extra_footer_patterns)
        )
        self._summary_patterns = tuple(
            re.compile(p, re.IGNORECASE)
            for p in (*_DEFAULT_SUMMARY_PATTERNS, *config.extra_summary_patterns)
        )

        # Build merged header keyword lookup including bank-specific aliases.
        merged_keywords: dict[str, set[str]] = {
            role: set(words) for role, words in _DEFAULT_HEADER_KEYWORDS.items()
        }
        for role, aliases in config.header_aliases.items():
            merged_keywords.setdefault(role, set()).update(
                re.sub(r"[^a-z\s]", "", alias.lower()).strip() for alias in aliases
            )
        self._header_keywords = merged_keywords

        merged_meta = dict(_DEFAULT_METADATA_PATTERNS)
        merged_meta.update(config.metadata_patterns)
        self._meta_patterns = {
            key: re.compile(pattern, re.IGNORECASE)
            for key, pattern in merged_meta.items()
        }

    def detect(self, first_page_text: str) -> bool:
        """Match page-1 text against declarative detect_patterns / detect_any_patterns."""
        if not first_page_text.strip():
            return False
        if not self._detect_all and not self._detect_any:
            return False
        if self._detect_all and not all(
            pat.search(first_page_text) for pat in self._detect_all
        ):
            return False
        if self._detect_any and not any(
            pat.search(first_page_text) for pat in self._detect_any
        ):
            return False
        return True

    def _is_footer_line(self, text: str) -> bool:
        stripped = text.strip()
        return any(pattern.search(stripped) for pattern in self._footer_patterns)

    def _is_summary_line(self, text: str) -> bool:
        stripped = text.strip()
        return any(pattern.search(stripped) for pattern in self._summary_patterns)

    def _match_header_role(self, token_text: str) -> str | None:
        normalized = re.sub(r"[^a-z\s]", "", token_text.lower()).strip()
        if not normalized:
            return None
        for role, keywords in self._header_keywords.items():
            if normalized in keywords:
                return role
        return None

    def _detect_column_headers(
        self, line: list[dict[str, Any]]
    ) -> dict[str, _ColumnSpec] | None:
        """Detect a table column header line and return column coordinate specs."""
        detected: dict[str, _ColumnSpec] = {}
        i = 0
        while i < len(line):
            matched_role: str | None = None
            span_end = i

            if i + 1 < len(line):
                gap = _coord(line[i + 1]["x0"]) - _coord(line[i]["x1"])
                if gap <= Decimal("12"):
                    two_word = f"{line[i]['text']} {line[i + 1]['text']}"
                    matched_role = self._match_header_role(two_word)
                    if matched_role is not None:
                        span_end = i + 1

            if matched_role is None:
                matched_role = self._match_header_role(line[i]["text"])

            if matched_role is not None and matched_role not in detected:
                detected[matched_role] = _ColumnSpec(
                    role=matched_role,
                    x0=_coord(line[i]["x0"]),
                    x1=_coord(line[span_end]["x1"]),
                )
                i = span_end + 1
            else:
                i += 1

        # If a statement only has a "Posting Date" column and no separate "Date", treat it as "date".
        if "date" not in detected and "post_date" in detected:
            post_spec = detected.pop("post_date")
            detected["date"] = _ColumnSpec(
                role="date", x0=post_spec.x0, x1=post_spec.x1
            )

        has_date_and_desc = "date" in detected and "description" in detected
        has_money_col = (
            "debit" in detected or "credit" in detected or "amount" in detected
        )
        if has_date_and_desc and has_money_col:
            return detected
        return None

    def _assign_words_to_columns(
        self,
        line: list[dict[str, Any]],
        columns: dict[str, _ColumnSpec],
    ) -> dict[str, str]:
        """Assign words in a visual line to column buckets using explicit or header x-ranges."""
        buckets: dict[str, list[str]] = {role: [] for role in columns}

        # Fast path when fixed x-ranges are explicitly configured in the bank template.
        if self.config.column_x_ranges is not None:
            for word in line:
                text = word["text"].strip()
                if not text:
                    continue
                wx_mid = (_coord(word["x0"]) + _coord(word["x1"])) / Decimal("2")
                assigned = False
                for role, (x_min, x_max) in self.config.column_x_ranges.items():
                    if x_min <= wx_mid <= x_max:
                        buckets.setdefault(role, []).append(text)
                        assigned = True
                        break
                if not assigned and "description" in buckets:
                    buckets["description"].append(text)
            return {role: " ".join(tokens).strip() for role, tokens in buckets.items()}

        text_cols = sorted(
            (spec for role, spec in columns.items() if role not in _NUMERIC_ROLES),
            key=lambda c: c.x0,
        )
        numeric_cols = sorted(
            (spec for role, spec in columns.items() if role in _NUMERIC_ROLES),
            key=lambda c: c.x0,
        )
        first_numeric_x0 = numeric_cols[0].x0 if numeric_cols else Decimal("99999")

        # Compute non-overlapping horizontal cutoffs between adjacent text columns.
        text_cutoffs: list[tuple[str, Decimal]] = []
        for idx, col in enumerate(text_cols):
            if idx + 1 < len(text_cols):
                right_bound = text_cols[idx + 1].x0 - Decimal("4")
            else:
                right_bound = Decimal("99999")
            text_cutoffs.append((col.role, right_bound))

        for word in line:
            text = word["text"].strip()
            if not text:
                continue
            wx0 = _coord(word["x0"])
            wx1 = _coord(word["x1"])

            # Check numeric region first when word is positioned near numeric columns.
            if numeric_cols and wx1 >= first_numeric_x0 - Decimal("35"):
                is_num_token = _is_numeric_col_token(text)
                best_col: _ColumnSpec | None = None
                best_dist: Decimal | None = None
                for col in numeric_cols:
                    if wx1 >= col.x0 and wx0 <= col.x1:
                        dist = Decimal("0")
                    elif wx1 < col.x0:
                        dist = col.x0 - wx1
                    else:
                        dist = wx0 - col.x1

                    if best_dist is None or dist < best_dist:
                        best_dist = dist
                        best_col = col

                if best_col is not None and best_dist is not None:
                    in_numeric_region = (
                        (is_num_token and best_dist <= Decimal("24"))
                        or (
                            wx0 >= first_numeric_x0 - Decimal("8")
                            and best_dist <= Decimal("18")
                        )
                    )
                    if in_numeric_region:
                        buckets[best_col.role].append(text)
                        continue

            # Otherwise route to left-to-right text column (date, post_date, description, reference).
            routed = False
            for role, right_bound in text_cutoffs:
                if wx0 < right_bound:
                    buckets[role].append(text)
                    routed = True
                    break
            if not routed and "description" in buckets:
                buckets["description"].append(text)

        return {role: " ".join(tokens).strip() for role, tokens in buckets.items()}

    def _try_parse_date(
        self,
        raw: str,
        *,
        period_start: str,
        period_end: str,
    ) -> str | None:
        if not raw.strip():
            return None
        try:
            return normalize_date(
                raw,
                day_first=self.config.day_first,
                period_start=period_start,
                period_end=period_end,
            )
        except (ValueError, TypeError):
            return None

    def _try_parse_cell_decimal(self, raw: str) -> Decimal | None:
        stripped = raw.strip()
        if not stripped or _EMPTY_PLACEHOLDER_RE.match(stripped):
            return None
        try:
            return parse_decimal(
                stripped, decimal_format=self.config.decimal_format
            )
        except (ValueError, TypeError):
            return None

    def _extract_metadata(
        self,
        first_page_text: str,
        full_text: str,
        *,
        page_count: int,
    ) -> StatementMetadata:
        lines = [ln.strip() for ln in first_page_text.splitlines() if ln.strip()]

        bank_match = self._meta_patterns["bank_name"].search(first_page_text)
        if bank_match:
            bank_name: str | None = bank_match.group(1).strip()
        elif lines:
            bank_name = lines[0]
        else:
            bank_name = None

        account_match = self._meta_patterns["account_number"].search(
            first_page_text
        ) or self._meta_patterns["account_number"].search(full_text)
        account_number_masked = (
            account_match.group(1).strip() if account_match else None
        )

        currency_match = self._meta_patterns["currency"].search(
            first_page_text
        ) or self._meta_patterns["currency"].search(full_text)
        currency = (
            currency_match.group(1).upper()
            if currency_match
            else self.config.currency
        )

        period_match = self._meta_patterns["period"].search(
            first_page_text
        ) or self._meta_patterns["period"].search(full_text)
        if not period_match:
            raise StatementParseError(
                "Could not extract statement period (period_start / period_end) from PDF."
            )
        period_start = normalize_date(
            period_match.group(1).strip(), day_first=self.config.day_first
        )
        period_end = normalize_date(
            period_match.group(2).strip(), day_first=self.config.day_first
        )

        opening_match = self._meta_patterns["opening_balance"].search(
            first_page_text
        ) or self._meta_patterns["opening_balance"].search(full_text)
        if not opening_match:
            raise StatementParseError(
                "Could not extract Opening / Previous Balance from PDF."
            )
        opening_balance = parse_decimal(
            _extract_first_amount_token(opening_match.group(1)),
            decimal_format=self.config.decimal_format,
        )

        closing_match = self._meta_patterns["closing_balance"].search(
            first_page_text
        ) or self._meta_patterns["closing_balance"].search(full_text)
        if not closing_match:
            raise StatementParseError(
                "Could not extract Closing / New Balance from PDF."
            )
        closing_balance = parse_decimal(
            _extract_first_amount_token(closing_match.group(1)),
            decimal_format=self.config.decimal_format,
        )

        return StatementMetadata(
            bank_name=bank_name,
            account_number_masked=account_number_masked,
            statement_type=self.config.statement_type,
            currency=currency,
            currency_minor_units=self.config.currency_minor_units,
            period_start=period_start,
            period_end=period_end,
            opening_balance=opening_balance,
            closing_balance=closing_balance,
            parser_name=self.name,
            page_count=page_count,
        )

    def parse(self, pdf: pdfplumber.PDF) -> ParsedStatement:
        """Extract metadata and coordinate-aligned transactions across all pages."""
        page_texts = [(page.extract_text() or "") for page in pdf.pages]
        first_page_text = page_texts[0] if page_texts else ""
        full_text = "\n".join(page_texts)

        metadata = self._extract_metadata(
            first_page_text, full_text, page_count=len(pdf.pages)
        )

        columns: dict[str, _ColumnSpec] | None = (
            {
                role: _ColumnSpec(role=role, x0=bounds[0], x1=bounds[1])
                for role, bounds in self.config.column_x_ranges.items()
            }
            if self.config.column_x_ranges is not None
            else None
        )

        pending: _PendingTransaction | None = None
        transactions: list[NormalizedTransaction] = []
        row_counter = 0

        def _flush_pending() -> None:
            nonlocal pending, row_counter
            if pending is None:
                return
            merged_description = re.sub(
                r"\s+", " ", " ".join(pending.description_parts)
            ).strip()
            candidate = NormalizedTransaction(
                transaction_date=pending.transaction_date,
                post_date=pending.post_date,
                description=merged_description,
                reference=pending.reference,
                debit=pending.debit,
                credit=pending.credit,
                running_balance=pending.running_balance,
                page_number=pending.page_number,
                source_row_index=pending.source_row_index,
                raw_text_line="\n".join(pending.raw_lines),
            )
            pending = None

            # Drop provable running-balance-identical page-break carry-over duplicates.
            if transactions and _is_carryover_page_break_duplicate(
                transactions[-1], candidate
            ):
                row_counter -= 1
                return

            transactions.append(candidate)

        cc_polarity = self.config.effective_credit_card_polarity

        for page_idx, page in enumerate(pdf.pages, start=1):
            page_height = _coord(page.height)
            footer_y_limit = page_height - self.config.footer_margin_pt

            raw_words = page.extract_words(
                keep_blank_chars=False,
                use_text_flow=False,
            )
            body_words = [
                w for w in raw_words if _coord(w["top"]) < footer_y_limit
            ]
            lines = _group_words_into_lines(
                body_words, y_tolerance=self.config.line_tolerance_pt
            )

            page_header_seen = False
            for line in lines:
                full_line = _line_text(line)
                if not full_line or self._is_footer_line(full_line):
                    continue

                detected = self._detect_column_headers(line)
                if detected is not None:
                    if self.config.column_x_ranges is None:
                        columns = detected
                    page_header_seen = True
                    continue

                if columns is None:
                    continue
                if not page_header_seen:
                    line_top = _coord(line[0]["top"])
                    if line_top < self.config.header_margin_pt:
                        continue
                    has_header_below = any(
                        self._detect_column_headers(later) is not None
                        for later in lines
                        if _coord(later[0]["top"]) > line_top
                    )
                    if has_header_below:
                        continue

                if self._is_summary_line(full_line):
                    _flush_pending()
                    continue

                buckets = self._assign_words_to_columns(line, columns)
                parsed_date = self._try_parse_date(
                    buckets.get("date", ""),
                    period_start=metadata.period_start,
                    period_end=metadata.period_end,
                )
                parsed_post_date = self._try_parse_date(
                    buckets.get("post_date", ""),
                    period_start=metadata.period_start,
                    period_end=metadata.period_end,
                )
                reference_val = buckets.get("reference", "").strip() or None

                debit_val = self._try_parse_cell_decimal(buckets.get("debit", ""))
                credit_val = self._try_parse_cell_decimal(buckets.get("credit", ""))
                amount_raw = buckets.get("amount", "").strip()
                balance_val = self._try_parse_cell_decimal(buckets.get("balance", ""))

                has_separate_amounts = (
                    debit_val is not None or credit_val is not None
                )
                has_signed_amount = False
                signed_debit = Decimal("0.00")
                signed_credit = Decimal("0.00")
                if (
                    not has_separate_amounts
                    and amount_raw
                    and not _EMPTY_PLACEHOLDER_RE.match(amount_raw)
                ):
                    try:
                        signed_debit, signed_credit = parse_signed_amount(
                            amount_raw,
                            credit_card_polarity=cc_polarity,
                            decimal_format=self.config.decimal_format,
                        )
                        has_signed_amount = True
                    except (ValueError, TypeError):
                        has_signed_amount = False

                has_amount = has_separate_amounts or has_signed_amount
                desc_text = buckets.get("description", "").strip()

                if parsed_date is not None and has_amount:
                    _flush_pending()
                    row_counter += 1
                    if has_separate_amounts:
                        txn_debit = (
                            debit_val if debit_val is not None else Decimal("0.00")
                        )
                        txn_credit = (
                            credit_val if credit_val is not None else Decimal("0.00")
                        )
                    else:
                        txn_debit = signed_debit
                        txn_credit = signed_credit

                    pending = _PendingTransaction(
                        page_number=page_idx,
                        source_row_index=row_counter,
                        transaction_date=parsed_date,
                        post_date=parsed_post_date,
                        reference=reference_val,
                        description_parts=[desc_text]
                        if desc_text
                        else ["(No description)"],
                        debit=txn_debit,
                        credit=txn_credit,
                        running_balance=balance_val,
                        raw_lines=[full_line],
                    )
                elif (
                    parsed_date is None
                    and parsed_post_date is None
                    and not has_amount
                    and balance_val is None
                    and desc_text
                    and pending is not None
                ):
                    pending.description_parts.append(desc_text)
                    pending.raw_lines.append(full_line)

        _flush_pending()

        if not transactions:
            raise StatementParseError(
                "No transactions could be extracted from the PDF statement."
            )

        return ParsedStatement(metadata=metadata, transactions=transactions)
