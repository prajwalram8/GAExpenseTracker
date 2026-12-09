"""Typed exception hierarchy for the PDF statement parser, approval workflow, and categorizer."""

from __future__ import annotations


class ParserError(Exception):
    """Base exception for all statement parsing and ingestion errors."""


class PasswordRequiredError(ParserError):
    """Raised when an encrypted PDF is supplied without a password."""


class InvalidPasswordError(ParserError):
    """Raised when the supplied password fails to decrypt an encrypted PDF."""


class ScannedPdfNotSupportedError(ParserError):
    """Raised when a PDF contains no extractable text layer (image-only/scanned)."""


class DuplicateStatementError(ParserError):
    """Raised when a statement with the same raw SHA-256 hash was already ingested."""

    def __init__(self, file_sha256: str, message: str | None = None) -> None:
        self.file_sha256 = file_sha256
        super().__init__(
            message or f"Statement with SHA-256 '{file_sha256}' has already been ingested."
        )


class StatementParseError(ParserError):
    """Raised when a PDF statement cannot be parsed into structured transactions."""


class StatementNotFoundError(ParserError):
    """Raised when a requested statement ID does not exist in SQLite."""


class StagingTransactionNotFoundError(ParserError):
    """Raised when a requested staging transaction ID does not exist in SQLite."""


class StatementAlreadyApprovedError(ParserError):
    """Raised when attempting to mutate, re-approve, or delete an already approved statement."""


class FlaggedApprovalRequiresOverrideError(ParserError):
    """Raised when approving a FLAGGED statement without explicit override and audit note."""


class CategoryNotFoundError(ParserError):
    """Raised when a requested category ID does not exist in SQLite."""


class CategoryAlreadyExistsError(ParserError):
    """Raised when attempting to create a category with a duplicate slug or name."""


class RuleNotFoundError(ParserError):
    """Raised when a requested categorization rule ID does not exist in SQLite."""


class TransactionNotFoundError(ParserError):
    """Raised when a requested approved ledger transaction ID does not exist in SQLite."""
