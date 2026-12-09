"""Phase 1 deterministic 6-stage PDF bank statement parser."""

from parser.adapters.base import BaseStatementParser
from parser.adapters.cbd import CBDStatementParser
from parser.adapters.enbd import ENBDStatementParser
from parser.adapters.fab import FABStatementParser
from parser.adapters.generic import GenericTableParser
from parser.adapters.mashreq import MashreqStatementParser
from parser.adapters.template import BankTemplateConfig, TemplateStatementParser
from parser.db import ExpenseTrackerDB
from parser.exceptions import (
    DuplicateStatementError,
    InvalidPasswordError,
    ParserError,
    PasswordRequiredError,
    ScannedPdfNotSupportedError,
    StatementParseError,
)
from parser.models import (
    IngestionResult,
    NormalizedTransaction,
    ParsedStatement,
    StatementMetadata,
    ValidationIssue,
    ValidationReport,
    decimal_to_minor_units,
    minor_units_to_decimal,
    normalize_date,
    parse_decimal,
    parse_signed_amount,
)
from parser.pipeline import StatementIngestionPipeline
from parser.preflight import PreflightResult, compute_sha256, run_preflight
from parser.registry import ParserRegistry
from parser.validator import validate_statement

__all__ = [
    "BankTemplateConfig",
    "BaseStatementParser",
    "CBDStatementParser",
    "DuplicateStatementError",
    "ENBDStatementParser",
    "ExpenseTrackerDB",
    "FABStatementParser",
    "GenericTableParser",
    "IngestionResult",
    "InvalidPasswordError",
    "MashreqStatementParser",
    "NormalizedTransaction",
    "ParsedStatement",
    "ParserError",
    "ParserRegistry",
    "PasswordRequiredError",
    "PreflightResult",
    "ScannedPdfNotSupportedError",
    "StatementIngestionPipeline",
    "StatementMetadata",
    "StatementParseError",
    "TemplateStatementParser",
    "ValidationIssue",
    "ValidationReport",
    "compute_sha256",
    "decimal_to_minor_units",
    "minor_units_to_decimal",
    "normalize_date",
    "parse_decimal",
    "parse_signed_amount",
    "run_preflight",
    "validate_statement",
]
