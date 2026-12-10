"""Pydantic v2 HTTP request/response schemas with exact decimal-string monetary fields."""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from categorizer.defaults import EntryKind
from parser.models import (
    IsoDateStr,
    ReconciliationStatus,
    StatementType,
    ValidationSeverity,
    parse_decimal,
)

ApprovalStatus = Literal["PENDING", "APPROVED", "REJECTED"]
ReviewStatus = Literal["PENDING", "APPROVED", "REJECTED"]
MatchField = Literal["description", "bank_name", "reference"]
MatchType = Literal["contains", "regex", "starts_with", "exact"]
RuleDirection = Literal["any", "debit", "credit"]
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
    category_id: int | None
    category_slug: str
    category_name: str
    category_color: str
    entry_kind: EntryKind
    merchant_normalized: str | None
    matched_rule_id: int | None
    is_manual_override: bool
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
            category_id=(
                int(rec["category_id"]) if rec.get("category_id") is not None else None
            ),
            category_slug=str(rec.get("category_slug", "uncategorized")),
            category_name=str(rec.get("category_name", "Uncategorized")),
            category_color=str(rec.get("category_color", "#94a3b8")),
            entry_kind=rec.get("entry_kind", "EXPENSE"),
            merchant_normalized=rec.get("merchant_normalized"),
            matched_rule_id=(
                int(rec["matched_rule_id"])
                if rec.get("matched_rule_id") is not None
                else None
            ),
            is_manual_override=bool(rec.get("is_manual_override", 0)),
            approved_at=str(rec["approved_at"]),
        )


class LedgerListResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    items: list[LedgerTransactionDTO]
    total_count: int
    total_debits: str
    total_credits: str
    net_amount: str
    real_spend: str = "0.00"
    card_payments: str = "0.00"
    refunds_credits: str = "0.00"


# --- Phase 3: Categories, Rules & Consumer Insights DTOs ---


class CategoryDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: int
    slug: str
    name: str
    default_entry_kind: EntryKind
    color_hex: str
    is_spend: bool
    is_system: bool
    transaction_count: int = 0

    @classmethod
    def from_record(cls, rec: dict[str, Any]) -> CategoryDTO:
        return cls(
            id=int(rec["id"]),
            slug=str(rec["slug"]),
            name=str(rec["name"]),
            default_entry_kind=rec["default_entry_kind"],
            color_hex=str(rec["color_hex"]),
            is_spend=bool(rec["is_spend"]),
            is_system=bool(rec["is_system"]),
            transaction_count=int(rec.get("transaction_count", 0)),
        )


class CategoryCreateDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=60)
    default_entry_kind: EntryKind = "EXPENSE"
    color_hex: str = Field(default="#0f766e", pattern=r"^#[0-9a-fA-F]{6}$")
    is_spend: bool = True
    slug: str | None = None


class CategorizationRuleDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: int
    name: str
    priority: int
    match_field: MatchField
    match_type: MatchType
    pattern: str
    direction: RuleDirection
    bank_filter: str | None
    category_id: int
    category_name: str
    category_slug: str
    category_color: str
    entry_kind: EntryKind
    merchant_normalized: str | None
    is_active: bool
    created_at: str

    @classmethod
    def from_record(cls, rec: dict[str, Any]) -> CategorizationRuleDTO:
        return cls(
            id=int(rec["id"]),
            name=str(rec["name"]),
            priority=int(rec["priority"]),
            match_field=rec["match_field"],
            match_type=rec["match_type"],
            pattern=str(rec["pattern"]),
            direction=rec["direction"],
            bank_filter=rec.get("bank_filter"),
            category_id=int(rec["category_id"]),
            category_name=str(rec["category_name"]),
            category_slug=str(rec["category_slug"]),
            category_color=str(rec["category_color"]),
            entry_kind=rec["entry_kind"],
            merchant_normalized=rec.get("merchant_normalized"),
            is_active=bool(rec["is_active"]),
            created_at=str(rec["created_at"]),
        )


class RuleCreateDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    priority: int = Field(default=50, ge=0, le=9999)
    match_field: MatchField = "description"
    match_type: MatchType = "contains"
    pattern: str = Field(min_length=1, max_length=300)
    direction: RuleDirection = "any"
    bank_filter: str | None = None
    category_id: int = Field(ge=1)
    entry_kind: EntryKind = "EXPENSE"
    merchant_normalized: str | None = None
    is_active: bool = True


class RulePatchDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=100)
    priority: int | None = Field(default=None, ge=0, le=9999)
    match_field: MatchField | None = None
    match_type: MatchType | None = None
    pattern: str | None = Field(default=None, min_length=1, max_length=300)
    direction: RuleDirection | None = None
    bank_filter: str | None = None
    category_id: int | None = Field(default=None, ge=1)
    entry_kind: EntryKind | None = None
    merchant_normalized: str | None = None
    is_active: bool | None = None


class RulePreviewRequestDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    priority: int = Field(default=50, ge=0, le=9999)
    match_field: MatchField = "description"
    match_type: MatchType = "contains"
    pattern: str = Field(min_length=1, max_length=300)
    direction: RuleDirection = "any"
    bank_filter: str | None = None
    category_id: int = Field(ge=1)
    entry_kind: EntryKind = "EXPENSE"
    merchant_normalized: str | None = None
    exclude_rule_id: int | None = Field(default=None, ge=1)


class RulePreviewSampleDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    transaction_id: int
    transaction_date: str
    bank_name: str | None
    description: str
    amount: str
    currency: str
    current_category_name: str
    proposed_category_name: str
    would_change: bool
    is_manual_override: bool
    shadowed_by_higher_priority: bool


class RulePreviewResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    match_count: int
    would_change_count: int
    protected_manual_count: int
    shadowed_count: int
    samples: list[RulePreviewSampleDTO]


class ReapplyRulesResponseDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    evaluated_count: int
    updated_count: int
    skipped_manual_count: int


class TransactionCategoryOverrideDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: int | None = Field(default=None, ge=1)
    entry_kind: EntryKind | None = None
    merchant_normalized: str | None = None
    reset_to_rule: bool = False


class InsightsKpisDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    currency: str
    net_spend: str
    gross_spend: str
    total_refunds: str
    total_fees_interest: str
    total_cashback: str
    total_card_payments: str
    transaction_count: int
    spend_transaction_count: int
    uncategorized_count: int


class TopMoverDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    category_id: int | None
    category_name: str
    category_color: str
    current_month: str
    previous_month: str
    current_spend: str
    previous_spend: str
    delta_amount: str
    delta_pct: str | None


class InsightsComparisonsDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    latest_month: str | None
    latest_month_spend: str
    previous_month: str | None
    previous_month_spend: str | None
    mom_delta_amount: str | None
    mom_delta_pct: str | None
    three_month_avg_spend: str | None
    vs_three_month_avg_amount: str | None
    vs_three_month_avg_pct: str | None
    months_in_average: int
    top_mover: TopMoverDTO | None


class MonthlyTrendPointDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    month: str
    gross_spend: str
    refunds: str
    fees_interest: str
    net_spend: str
    net_spend_minor: int
    card_payments: str
    cashback: str
    tx_count: int
    mom_change_amount: str | None
    mom_change_pct: str | None


class CategoryBreakdownDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    category_id: int | None
    slug: str
    name: str
    color_hex: str
    net_spend: str
    net_spend_minor: int
    tx_count: int
    share_pct: str


class TopMerchantDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    merchant: str
    category_name: str
    category_color: str
    net_spend: str
    tx_count: int
    avg_amount: str
    last_date: str


class BankComparisonDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    bank_name: str
    net_spend: str
    fees_interest: str
    cashback: str
    net_benefit: str
    card_payments: str
    tx_count: int


class RecurringChargeDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    merchant: str
    category_name: str
    months_seen: int
    typical_amount: str
    total_spent: str
    last_date: str


class SpendOutlierDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    transaction_id: int
    transaction_date: str
    merchant: str
    description: str
    category_name: str
    bank_name: str
    amount: str
    category_avg: str
    multiple_of_avg: str


class DashboardInsightsDTO(BaseModel):
    model_config = ConfigDict(frozen=True)

    kpis: InsightsKpisDTO
    comparisons: InsightsComparisonsDTO
    available_currencies: list[str]
    available_banks: list[str]
    monthly_trend: list[MonthlyTrendPointDTO]
    category_breakdown: list[CategoryBreakdownDTO]
    top_merchants: list[TopMerchantDTO]
    bank_comparison: list[BankComparisonDTO]
    recurring_charges: list[RecurringChargeDTO]
    outliers: list[SpendOutlierDTO]
