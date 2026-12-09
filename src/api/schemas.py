"""Pydantic v2 HTTP request/response schemas with exact decimal-string monetary fields."""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from parser.models import (
    IsoDateStr,
    ReconciliationStatus,
    StatementType,
    ValidationSeverity,
    parse_decimal,
)

ApprovalStatus = Literal["PENDING", "APPROVED", "REJECTED"]
ReviewStatus = Literal["PENDING", "APPROVED", "REJECTED"]
BatchUploadStatus = Literal[
    "STAGED",
    "PASSWORD_REQUIRED",
    "INVALID_PASSWORD",
    "DUPLICATE",
    "SCANNED_PDF_NOT_SUPPORTED",
    "PARSE_ERROR",
]


def _fmt_dec(val: Decimal) -> str:
    return format(val, "f")


class ApiErrorDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    error_code: str
    message: str
    details: dict[str, Any] | None = None


class ValidationIssueDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    code: str
    severity: ValidationSeverity = "ERROR"
    message: str
    page_number: int | None = None
    source_row_index: int | None = None
    expected_value: str | None = None
    actual_value: str | None = None


class StatementSummaryDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: int
    file_sha256: str
    source_filename: str | None
    bank_name: str | None
    account_number_masked: str | None
    statement_type: StatementType
    currency: str
    currency_minor_units: int
    period_start: str
    period_end: str
    opening_balance: str
    closing_balance: str
    total_credits: str
    total_debits: str
    computed_closing_balance: str
    discrepancy: str
    opening_balance_minor: int
    closing_balance_minor: int
    total_credits_minor: int
    total_debits_minor: int
    parser_name: str
    page_count: int
    was_encrypted: bool
    reconciliation_status: ReconciliationStatus
    approval_status: ApprovalStatus
    approved_at: str | None
    approval_note: str | None
    transaction_count: int
    rejected_count: int
    issue_count: int
    ingested_at: str

    @classmethod
    def from_record(cls, rec: dict[str, Any]) -> StatementSummaryDTO:
        return cls(
            id=int(rec["id"]),
            file_sha256=str(rec["file_sha256"]),
            source_filename=rec.get("source_filename"),
            bank_name=rec.get("bank_name"),
            account_number_masked=rec.get("account_number_masked"),
            statement_type=rec["statement_type"],
            currency=str(rec["currency"]),
            currency_minor_units=int(rec["currency_minor_units"]),
            period_start=str(rec["period_start"]),
            period_end=str(rec["period_end"]),
            opening_balance=_fmt_dec(rec["opening_balance"]),
            closing_balance=_fmt_dec(rec["closing_balance"]),
            total_credits=_fmt_dec(rec["total_credits"]),
            total_debits=_fmt_dec(rec["total_debits"]),
            computed_closing_balance=_fmt_dec(rec["computed_closing_balance"]),
            discrepancy=_fmt_dec(rec["discrepancy"]),
            opening_balance_minor=int(rec["opening_balance_minor"]),
            closing_balance_minor=int(rec["closing_balance_minor"]),
            total_credits_minor=int(rec["total_credits_minor"]),
            total_debits_minor=int(rec["total_debits_minor"]),
            parser_name=str(rec["parser_name"]),
            page_count=int(rec["page_count"]),
            was_encrypted=bool(rec["was_encrypted"]),
            reconciliation_status=rec["reconciliation_status"],
            approval_status=rec["approval_status"],
            approved_at=rec.get("approved_at"),
            approval_note=rec.get("approval_note"),
            transaction_count=int(rec.get("transaction_count", 0)),
            rejected_count=int(rec.get("rejected_count", 0)),
            issue_count=int(rec.get("issue_count", 0)),
            ingested_at=str(rec["ingested_at"]),
        )


class StagingTransactionDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: int
    statement_id: int
    transaction_date: str
    post_date: str | None
    description: str
    reference: str | None
    debit: str
    credit: str
    signed_amount: str
    running_balance: str | None
    debit_minor: int
    credit_minor: int
    signed_amount_minor: int
    running_balance_minor: int | None
    page_number: int
    source_row_index: int
    raw_text_line: str
    reconciliation_status: ReconciliationStatus
    validation_errors: list[ValidationIssueDTO]
    review_status: ReviewStatus

    @classmethod
    def from_record(cls, rec: dict[str, Any]) -> StagingTransactionDTO:
        return cls(
            id=int(rec["id"]),
            statement_id=int(rec["statement_id"]),
            transaction_date=str(rec["transaction_date"]),
            post_date=rec.get("post_date"),
            description=str(rec["description"]),
            reference=rec.get("reference"),
            debit=_fmt_dec(rec["debit"]),
            credit=_fmt_dec(rec["credit"]),
            signed_amount=_fmt_dec(rec["signed_amount"]),
            running_balance=(
                _fmt_dec(rec["running_balance"])
                if rec.get("running_balance") is not None
                else None
            ),
            debit_minor=int(rec["debit_minor"]),
            credit_minor=int(rec["credit_minor"]),
            signed_amount_minor=int(rec["signed_amount_minor"]),
            running_balance_minor=(
                int(rec["running_balance_minor"])
                if rec.get("running_balance_minor") is not None
                else None
            ),
            page_number=int(rec["page_number"]),
            source_row_index=int(rec["source_row_index"]),
            raw_text_line=str(rec["raw_text_line"]),
            reconciliation_status=rec["reconciliation_status"],
            validation_errors=[
                ValidationIssueDTO(**err) for err in rec.get("validation_errors", [])
            ],
            review_status=rec["review_status"],
        )


class StatementDetailDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    statement: StatementSummaryDTO
    validation_errors: list[ValidationIssueDTO]
    transactions: list[StagingTransactionDTO]


class BatchUploadItemResultDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    filename: str
    status: BatchUploadStatus
    message: str
    statement: StatementSummaryDTO | None = None


class BatchUploadResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    results: list[BatchUploadItemResultDTO]
    staged_count: int
    error_count: int


def _parse_http_money(raw: Any) -> Decimal:
    try:
        return parse_decimal(raw)
    except TypeError as exc:
        raise ValueError(str(exc)) from exc


HttpMoneyDecimal = Annotated[Decimal, BeforeValidator(_parse_http_money)]


class StagingTransactionPatchDTO(BaseModel):
    """Partial update payload for editing or rejecting a staged transaction row."""

    model_config = ConfigDict(extra="forbid")

    transaction_date: IsoDateStr | None = None
    post_date: str | None = None
    description: str | None = Field(default=None, min_length=1)
    reference: str | None = None
    debit: HttpMoneyDecimal | None = None
    credit: HttpMoneyDecimal | None = None
    review_status: Literal["PENDING", "REJECTED"] | None = None


class StagingPatchResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    statement: StatementSummaryDTO
    validation_errors: list[ValidationIssueDTO]
    transaction: StagingTransactionDTO


class ApproveStatementRequestDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    override_flagged: bool = False
    approval_note: str | None = None


class ApproveStatementResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    statement: StatementSummaryDTO
    committed_count: int
    rejected_count: int


class CoverageCellDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    bank_name: str
    month: str
    statement_count: int
    latest_statement_id: int
    reconciliation_status: ReconciliationStatus
    approval_status: ApprovalStatus


class CoverageMatrixResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    banks: list[str]
    months: list[str]
    cells: list[CoverageCellDTO]


class LedgerTransactionDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: int
    staging_transaction_id: int | None
    statement_id: int
    bank_name: str | None
    account_number_masked: str | None
    statement_type: StatementType
    currency: str
    transaction_date: str
    post_date: str | None
    description: str
    reference: str | None
    debit: str
    credit: str
    signed_amount: str
    running_balance: str | None
    debit_minor: int
    credit_minor: int
    signed_amount_minor: int
    page_number: int
    source_row_index: int
    raw_text_line: str
    approved_at: str

    @classmethod
    def from_record(cls, rec: dict[str, Any]) -> LedgerTransactionDTO:
        return cls(
            id=int(rec["id"]),
            staging_transaction_id=(
                int(rec["staging_transaction_id"])
                if rec.get("staging_transaction_id") is not None
                else None
            ),
            statement_id=int(rec["statement_id"]),
            bank_name=rec.get("bank_name"),
            account_number_masked=rec.get("account_number_masked"),
            statement_type=rec["statement_type"],
            currency=str(rec["currency"]),
            transaction_date=str(rec["transaction_date"]),
            post_date=rec.get("post_date"),
            description=str(rec["description"]),
            reference=rec.get("reference"),
            debit=_fmt_dec(rec["debit"]),
            credit=_fmt_dec(rec["credit"]),
            signed_amount=_fmt_dec(rec["signed_amount"]),
            running_balance=(
                _fmt_dec(rec["running_balance"])
                if rec.get("running_balance") is not None
                else None
            ),
            debit_minor=int(rec["debit_minor"]),
            credit_minor=int(rec["credit_minor"]),
            signed_amount_minor=int(rec["signed_amount_minor"]),
            page_number=int(rec["page_number"]),
            source_row_index=int(rec["source_row_index"]),
            raw_text_line=str(rec["raw_text_line"]),
            approved_at=str(rec["approved_at"]),
        )


class LedgerListResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    items: list[LedgerTransactionDTO]
    total_count: int
    total_debits: str
    total_credits: str
    net_amount: str
