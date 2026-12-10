"""Pure deterministic rule evaluation and merchant-name normalization engine."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from categorizer.defaults import EntryKind

_FX_PAREN_RE = re.compile(r"\(\s*1\s+[A-Z]{3}.*?\)", re.IGNORECASE)
_FX_INLINE_RE = re.compile(
    r"\b\d+(?:,\d{3})*(?:\.\d{1,4})?\s*(?:USD|EUR|GBP|INR|SAR|AED)\b", re.IGNORECASE
)
_LOCATION_SUFFIX_RE = re.compile(
    r"(?:\s+(?:DUBAI|ABU\s+DHABI|ABUDHABI|SHARJAH|DXB|AUH|AMSTERDAM|STOCKHOLM|CORK|LONDON))*"
    r"(?:\s+(?:ARE|UAE|AE|IRL|NLD|SWE|GBR|USA|IND))+$",
    re.IGNORECASE,
)
_STORE_NUM_RE = re.compile(r"\s*#\d+\b")
_MULTI_SPACE_RE = re.compile(r"\s+")


@dataclass(frozen=True)
class ClassificationResult:
    category_id: int
    entry_kind: EntryKind
    merchant_normalized: str
    matched_rule_id: int | None


def validate_rule_pattern(match_type: str, pattern: str) -> None:
    """Validate pattern syntax upfront (compiling regexes to surface clean errors)."""
    if not pattern or not pattern.strip():
        raise ValueError("Rule pattern cannot be empty.")
    if match_type not in ("contains", "regex", "starts_with", "exact"):
        raise ValueError(f"Unsupported match_type: {match_type!r}")
    if match_type == "regex":
        try:
            re.compile(pattern, re.IGNORECASE)
        except re.error as exc:
            raise ValueError(f"Invalid regular expression {pattern!r}: {exc}") from exc


def normalize_merchant_fallback(description: str) -> str:
    """Produce a clean, human-readable merchant name when a rule omits merchant_normalized."""
    cleaned = description.strip()
    cleaned = _FX_PAREN_RE.sub("", cleaned)
    cleaned = _FX_INLINE_RE.sub("", cleaned)
    cleaned = _STORE_NUM_RE.sub("", cleaned)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned).strip()
    cleaned = _LOCATION_SUFFIX_RE.sub("", cleaned)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned).strip(" -*:/|")

    if not cleaned:
        return description.strip()[:48] or "Unknown"

    # Keep concise merchant label (first 48 chars) with clean casing if all-caps/all-lower.
    short = cleaned[:48].strip()
    if short.isupper() or short.islower():
        return short.title()
    return short


def _field_matches(match_type: str, pattern: str, target_value: str) -> bool:
    haystack = target_value.strip()
    needle = pattern.strip()
    if not haystack or not needle:
        return False

    if match_type == "contains":
        return needle.lower() in haystack.lower()
    if match_type == "starts_with":
        return haystack.lower().startswith(needle.lower())
    if match_type == "exact":
        return haystack.lower() == needle.lower()
    if match_type == "regex":
        return bool(re.search(needle, haystack, re.IGNORECASE))
    return False


def rule_matches_transaction(
    rule: dict[str, Any],
    *,
    description: str,
    bank_name: str | None,
    reference: str | None,
    debit_minor: int,
    credit_minor: int,
) -> bool:
    """Return True when a single rule's direction, bank filter, and field pattern match."""
    txn_direction = "credit" if (credit_minor > 0 and debit_minor == 0) else "debit"

    rule_dir = str(rule.get("direction", "any"))
    if rule_dir != "any" and rule_dir != txn_direction:
        return False

    bank_filter = rule.get("bank_filter")
    if bank_filter:
        if not bank_name or bank_filter.strip().lower() != bank_name.strip().lower():
            return False

    match_field = str(rule.get("match_field", "description"))
    if match_field == "description":
        target = description or ""
    elif match_field == "bank_name":
        target = bank_name or ""
    elif match_field == "reference":
        target = reference or ""
    else:
        return False

    return _field_matches(str(rule.get("match_type", "contains")), str(rule.get("pattern", "")), target)


def classify_transaction(
    *,
    description: str,
    bank_name: str | None,
    reference: str | None,
    statement_type: str,
    debit_minor: int,
    credit_minor: int,
    rules: list[dict[str, Any]],
    uncategorized_category_id: int,
    income_category_id: int | None = None,
) -> ClassificationResult:
    """Evaluate active categorization rules in priority order against a ledger transaction."""
    txn_direction = "credit" if (credit_minor > 0 and debit_minor == 0) else "debit"

    for rule in rules:
        if not rule.get("is_active", 1):
            continue

        if rule_matches_transaction(
            rule,
            description=description,
            bank_name=bank_name,
            reference=reference,
            debit_minor=debit_minor,
            credit_minor=credit_minor,
        ):
            merchant = (
                str(rule["merchant_normalized"]).strip()
                if rule.get("merchant_normalized")
                else normalize_merchant_fallback(description)
            )
            return ClassificationResult(
                category_id=int(rule["category_id"]),
                entry_kind=rule["entry_kind"],
                merchant_normalized=merchant,
                matched_rule_id=int(rule["id"]),
            )

    # Deterministic fallback when no rule matches.
    fallback_merchant = normalize_merchant_fallback(description)
    if txn_direction == "credit":
        if statement_type == "checking" and income_category_id is not None:
            return ClassificationResult(
                category_id=income_category_id,
                entry_kind="INCOME",
                merchant_normalized=fallback_merchant,
                matched_rule_id=None,
            )
        return ClassificationResult(
            category_id=uncategorized_category_id,
            entry_kind="REFUND",
            merchant_normalized=fallback_merchant,
            matched_rule_id=None,
        )

    return ClassificationResult(
        category_id=uncategorized_category_id,
        entry_kind="EXPENSE",
        merchant_normalized=fallback_merchant,
        matched_rule_id=None,
    )
