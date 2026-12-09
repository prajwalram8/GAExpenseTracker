"""Pydantic v2 data models, Decimal currency helpers, and ISO-8601 date normalization."""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator

DecimalFormat = Literal["auto", "us_uk", "european"]
StatementType = Literal["checking", "credit_card"]

_CURRENCY_PREFIX_RE = re.compile(
    r"^(?:USD|EUR|GBP|AED|CAD|AUD|CHF|JPY|INR|SAR|QAR|KWD|BHD|OMR|SGD|HKD)\s*",
    re.IGNORECASE,
)
_CURRENCY_SUFFIX_RE = re.compile(
    r"\s*(?:USD|EUR|GBP|AED|CAD|AUD|CHF|JPY|INR|SAR|QAR|KWD|BHD|OMR|SGD|HKD)$",
    re.IGNORECASE,
)
_CURRENCY_SYMBOLS_RE = re.compile(r"[$€£¥₹]")

_DATE_FORMATS_NAMED = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d %b %Y",
    "%d-%b-%Y",
    "%d %B %Y",
    "%d-%B-%Y",
    "%b %d, %Y",
    "%b %d %Y",
    "%B %d, %Y",
    "%B %d %Y",
    "%d %b %y",
    "%d-%b-%y",
    "%b %d, %y",
    "%b %d %y",
)

_DATE_FORMATS_DAY_FIRST = (
    "%d/%m/%Y",
    "%d-%m-%Y",
    "%d.%m.%Y",
    "%d/%m/%y",
    "%d-%m-%y",
    "%d.%m.%y",
    "%m/%d/%Y",
    "%m-%d-%Y",
    "%m/%d/%y",
    "%m-%d-%y",
)

_DATE_FORMATS_MONTH_FIRST = (
    "%m/%d/%Y",
    "%m-%d-%Y",
    "%m/%d/%y",
    "%m-%d-%y",
    "%d/%m/%Y",
    "%d-%m-%Y",
    "%d.%m.%Y",
    "%d/%m/%y",
    "%d-%m-%y",
    "%d.%m.%y",
)

_YEARLESS_NAMED_FORMATS = (
    "%d %b",
    "%d-%b",
    "%d %B",
    "%d-%B",
    "%b %d",
    "%B %d",
)

_YEARLESS_DAY_FIRST_FORMATS = (
    "%d/%m",
    "%d-%m",
    "%d.%m",
    "%m/%d",
    "%m-%d",
)

_YEARLESS_MONTH_FIRST_FORMATS = (
    "%m/%d",
    "%m-%d",
    "%d/%m",
    "%d-%m",
    "%d.%m",
)

_EU_DOT_THOUSANDS_RE = re.compile(r"^\d{1,3}(?:\.\d{3})+$")
_EU_COMMA_DECIMAL_RE = re.compile(r"^\d+,\d{1,2}$")


def _normalize_numeric_separators(
    cleaned: str,
    *,
    decimal_format: DecimalFormat = "auto",
) -> str:
    """Normalize US/UK (1,234.56), Indian (1,23,456.78), and European (1.234,56) digits."""
    has_dot = "." in cleaned
    has_comma = "," in cleaned

    if decimal_format == "european":
        return cleaned.replace(".", "").replace(",", ".")

    if decimal_format == "us_uk":
        return cleaned.replace(",", "")

    # Auto-detect separator roles deterministically:
    if has_dot and has_comma:
        # Whichever separator appears last is the decimal separator.
        if cleaned.rfind(",") > cleaned.rfind("."):
            return cleaned.replace(".", "").replace(",", ".")
        return cleaned.replace(",", "")

    if has_comma and not has_dot:
        # e.g., "45,67" -> European decimal; "1,234" or "1,23,456" -> thousands grouping.
        if _EU_COMMA_DECIMAL_RE.match(cleaned):
            return cleaned.replace(",", ".")
        return cleaned.replace(",", "")

    # Only dots or neither: keep dots as decimal points unless multiple dots appear (e.g. 1.234.567).
    if cleaned.count(".") > 1 and _EU_DOT_THOUSANDS_RE.match(cleaned):
        return cleaned.replace(".", "")

    return cleaned


def parse_decimal(raw: Any, *, decimal_format: DecimalFormat = "auto") -> Decimal:
    """Parse a currency amount strictly into a finite Decimal.

    Supports US/UK (1,234.56), Indian (1,23,456.78), and European (1.234,56) formats.
    Explicitly rejects float and bool inputs to enforce zero floating-point
    representation in financial math.
    """
    if isinstance(raw, bool):
        raise TypeError("Boolean values are not valid monetary amounts.")
    if isinstance(raw, float):
        raise TypeError(
            "Float values are forbidden for monetary amounts; use Decimal or str."
        )
    if isinstance(raw, Decimal):
        if not raw.is_finite():
            raise ValueError("Monetary Decimal value must be finite.")
        return raw
    if isinstance(raw, int):
        return Decimal(raw)
    if not isinstance(raw, str):
        raise TypeError(f"Unsupported monetary value type: {type(raw).__name__}")

    cleaned = raw.strip()
    if not cleaned:
        raise ValueError("Empty string cannot be parsed as a monetary amount.")

    negative = False
    if cleaned.startswith("(") and cleaned.endswith(")"):
        negative = True
        cleaned = cleaned[1:-1].strip()

    if cleaned.endswith("-"):
        negative = True
        cleaned = cleaned[:-1].strip()
    elif cleaned.startswith("-"):
        negative = True
        cleaned = cleaned[1:].strip()
    elif cleaned.startswith("+"):
        cleaned = cleaned[1:].strip()

    cleaned = _CURRENCY_PREFIX_RE.sub("", cleaned)
    cleaned = _CURRENCY_SUFFIX_RE.sub("", cleaned)
    cleaned = _CURRENCY_SYMBOLS_RE.sub("", cleaned)
    cleaned = cleaned.replace(" ", "")

    if cleaned.endswith("-"):
        negative = True
        cleaned = cleaned[:-1]
    elif cleaned.startswith("-"):
        negative = True
        cleaned = cleaned[1:]

    if not cleaned:
        raise ValueError(f"Unable to parse monetary amount from {raw!r}.")

    normalized = _normalize_numeric_separators(cleaned, decimal_format=decimal_format)

    try:
        value = Decimal(normalized)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid monetary amount: {raw!r}") from exc

    if not value.is_finite():
        raise ValueError(f"Monetary amount must be finite: {raw!r}")

    return -abs(value) if negative else value


def parse_signed_amount(
    raw: str | Decimal | int,
    *,
    credit_card_polarity: bool = False,
    decimal_format: DecimalFormat = "auto",
) -> tuple[Decimal, Decimal]:
    """Convert a single signed amount cell into (debit, credit) non-negative Decimals.

    Checking convention (`credit_card_polarity=False`):
    - Negative values, parentheses `(10.00)`, trailing `-`, or `DR` suffix -> debit.
    - Positive values or `CR` suffix -> credit.

    Credit-card convention (`credit_card_polarity=True`):
    - Positive values or `DR` suffix -> debit (purchase/charge/fee).
    - Negative values, parentheses `(10.00)`, trailing `-`, or `CR` suffix -> credit (payment/refund).
    """
    if isinstance(raw, str):
        text = raw.strip()
        upper = text.upper()
        if upper.endswith("DR"):
            amount = abs(
                parse_decimal(text[:-2].strip(), decimal_format=decimal_format)
            )
            return amount, Decimal("0.00")
        if upper.endswith("CR"):
            amount = abs(
                parse_decimal(text[:-2].strip(), decimal_format=decimal_format)
            )
            return Decimal("0.00"), amount
        value = parse_decimal(text, decimal_format=decimal_format)
    else:
        value = parse_decimal(raw, decimal_format=decimal_format)

    if value == Decimal("0"):
        return Decimal("0.00"), Decimal("0.00")

    if credit_card_polarity:
        if value > Decimal("0"):
            return value, Decimal("0.00")
        return Decimal("0.00"), abs(value)

    if value < Decimal("0"):
        return abs(value), Decimal("0.00")
    return Decimal("0.00"), value


def decimal_to_minor_units(value: Decimal, minor_units: int = 2) -> int:
    """Convert an exact Decimal amount to exact integer minor units (e.g., cents/fils)."""
    if isinstance(value, bool) or isinstance(value, float):
        raise TypeError("Float/bool values are forbidden; pass a Decimal.")
    if not isinstance(value, Decimal) or not value.is_finite():
        raise ValueError(f"Expected a finite Decimal, got {value!r}")
    if minor_units < 0:
        raise ValueError("minor_units must be non-negative.")

    scale = Decimal(10) ** minor_units
    scaled = value * scale
    if scaled != scaled.to_integral_value():
        raise ValueError(
            f"Amount {value} has more precision than {minor_units} minor unit digits."
        )
    return int(scaled)


def minor_units_to_decimal(amount_minor: int, minor_units: int = 2) -> Decimal:
    """Convert exact integer minor units back into a quantized Decimal."""
    if isinstance(amount_minor, bool) or not isinstance(amount_minor, int):
        raise TypeError("amount_minor must be an integer.")
    if minor_units < 0:
        raise ValueError("minor_units must be non-negative.")

    scale = Decimal(10) ** minor_units
    quantizer = Decimal(10) ** (-minor_units)
    return (Decimal(amount_minor) / scale).quantize(quantizer)


def _infer_year_for_month_day(
    month: int,
    day: int,
    period_start: date,
    period_end: date,
) -> date:
    """Choose the deterministic calendar year for a year-less (month, day) using the statement period.

    Handles cross-year Dec -> Jan statement rollovers and leap years safely.
    """
    candidate_years = sorted({period_start.year, period_end.year})
    candidates: list[date] = []
    for yr in candidate_years:
        try:
            candidates.append(date(yr, month, day))
        except ValueError:
            continue

    if not candidates:
        raise ValueError(
            f"Invalid calendar day {month:02d}-{day:02d} for years {candidate_years}."
        )

    for cand in candidates:
        if period_start <= cand <= period_end:
            return cand

    # If outside period (e.g., an anomaly that Stage 5 should flag), pick nearest boundary year.
    return min(
        candidates,
        key=lambda d: min(abs((d - period_start).days), abs((d - period_end).days)),
    )


def normalize_date(
    raw: str | date | datetime,
    *,
    day_first: bool = True,
    period_start: str | date | None = None,
    period_end: str | date | None = None,
) -> str:
    """Normalize a date value or bank date string into ISO-8601 (YYYY-MM-DD).

    When `period_start` and `period_end` are supplied, also supports year-less
    dates (e.g., `28 Dec`, `05/01`, `Jan 03`) with Dec -> Jan rollover inference.
    """
    if isinstance(raw, datetime):
        return raw.date().isoformat()
    if isinstance(raw, date):
        return raw.isoformat()
    if not isinstance(raw, str):
        raise TypeError(f"Unsupported date value type: {type(raw).__name__}")

    cleaned = re.sub(r"\s+", " ", raw.strip())
    if not cleaned:
        raise ValueError("Empty string cannot be normalized to a date.")

    formats = _DATE_FORMATS_NAMED + (
        _DATE_FORMATS_DAY_FIRST if day_first else _DATE_FORMATS_MONTH_FIRST
    )
    for fmt in formats:
        try:
            return datetime.strptime(cleaned, fmt).date().isoformat()
        except ValueError:
            continue

    # Year-less date fallback using statement period bounds.
    if period_start is not None and period_end is not None:
        start_dt = (
            date.fromisoformat(normalize_date(period_start, day_first=day_first))
            if isinstance(period_start, str)
            else period_start
        )
        end_dt = (
            date.fromisoformat(normalize_date(period_end, day_first=day_first))
            if isinstance(period_end, str)
            else period_end
        )

        yearless_formats = _YEARLESS_NAMED_FORMATS + (
            _YEARLESS_DAY_FIRST_FORMATS
            if day_first
            else _YEARLESS_MONTH_FIRST_FORMATS
        )
        # Parse with a leap year (2024) so "29 Feb" parses cleanly before year inference.
        for fmt in yearless_formats:
            try:
                parsed = datetime.strptime(f"{cleaned} 2024", f"{fmt} %Y").date()
                inferred = _infer_year_for_month_day(
                    parsed.month, parsed.day, start_dt, end_dt
                )
                return inferred.isoformat()
            except ValueError:
                continue

    raise ValueError(f"Unrecognized date format: {raw!r}")


StrictMoneyDecimal = Annotated[Decimal, BeforeValidator(parse_decimal)]
IsoDateStr = Annotated[str, BeforeValidator(normalize_date)]
ReconciliationStatus = Literal["PASSED", "FLAGGED"]
ValidationSeverity = Literal["ERROR", "WARNING"]


class StatementMetadata(BaseModel):
    """Normalized header-level metadata extracted from a bank or credit-card statement."""

    model_config = ConfigDict(frozen=True)

    bank_name: str | None = None
    account_number_masked: str | None = None
    statement_type: StatementType = "checking"
    currency: str = Field(default="USD", min_length=3, max_length=3)
    currency_minor_units: int = Field(default=2, ge=0, le=4)
    period_start: IsoDateStr
    period_end: IsoDateStr
    opening_balance: StrictMoneyDecimal
    closing_balance: StrictMoneyDecimal
    parser_name: str
    page_count: int = Field(ge=1)


class NormalizedTransaction(BaseModel):
    """Normalized transaction row with full provenance metadata."""

    model_config = ConfigDict(frozen=True)

    transaction_date: IsoDateStr
    post_date: IsoDateStr | None = None
    description: str = Field(min_length=1)
    reference: str | None = None
    debit: StrictMoneyDecimal = Decimal("0.00")
    credit: StrictMoneyDecimal = Decimal("0.00")
    signed_amount: StrictMoneyDecimal | None = None
    running_balance: StrictMoneyDecimal | None = None
    page_number: int = Field(ge=1)
    source_row_index: int = Field(ge=1)
    raw_text_line: str = Field(min_length=1)

    @model_validator(mode="after")
    def _ensure_signed_amount(self) -> NormalizedTransaction:
        expected_signed = self.credit - self.debit
        if self.signed_amount is None:
            object.__setattr__(self, "signed_amount", expected_signed)
        elif self.signed_amount != expected_signed:
            raise ValueError(
                f"signed_amount ({self.signed_amount}) does not match "
                f"credit - debit ({expected_signed})."
            )
        return self


class ParsedStatement(BaseModel):
    """Output of Stage 2-4 parsing before verification and SQLite staging."""

    model_config = ConfigDict(frozen=True)

    metadata: StatementMetadata
    transactions: list[NormalizedTransaction]


class ValidationIssue(BaseModel):
    """A structured reconciliation or sanity-check finding from Stage 5."""

    model_config = ConfigDict(frozen=True)

    code: str
    severity: ValidationSeverity = "ERROR"
    message: str
    page_number: int | None = Field(default=None, ge=1)
    source_row_index: int | None = Field(default=None, ge=1)
    expected_value: str | None = None
    actual_value: str | None = None


class ValidationReport(BaseModel):
    """Complete Stage 5 verification result for a parsed statement."""

    model_config = ConfigDict(frozen=True)

    status: ReconciliationStatus
    opening_balance: StrictMoneyDecimal
    closing_balance: StrictMoneyDecimal
    total_credits: StrictMoneyDecimal
    total_debits: StrictMoneyDecimal
    computed_closing_balance: StrictMoneyDecimal
    statement_reconciliation_passed: bool
    running_balance_checked: bool
    running_balance_passed: bool
    issues: list[ValidationIssue] = Field(default_factory=list)


class IngestionResult(BaseModel):
    """End-to-end return payload from the 6-stage ingestion pipeline."""

    model_config = ConfigDict(frozen=True)

    statement_id: int = Field(ge=1)
    file_sha256: str = Field(min_length=64, max_length=64)
    was_encrypted: bool
    parsed_statement: ParsedStatement
    validation_report: ValidationReport
