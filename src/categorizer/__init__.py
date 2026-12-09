"""Phase 3 deterministic categorization rules engine and consumer insight analytics."""

from categorizer.analytics import build_dashboard_insights
from categorizer.defaults import DEFAULT_CATEGORIES, DEFAULT_RULES, ENTRY_KINDS
from categorizer.engine import (
    ClassificationResult,
    classify_transaction,
    normalize_merchant_fallback,
    validate_rule_pattern,
)

__all__ = [
    "ClassificationResult",
    "DEFAULT_CATEGORIES",
    "DEFAULT_RULES",
    "ENTRY_KINDS",
    "build_dashboard_insights",
    "classify_transaction",
    "normalize_merchant_fallback",
    "validate_rule_pattern",
]
