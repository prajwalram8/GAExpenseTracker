"""FastAPI routes for categories, deterministic categorization rules, and manual overrides."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Response, status
from fastapi.responses import JSONResponse

from api.dependencies import get_db
from api.schemas import (
    ApiErrorDTO,
    CategorizationRuleDTO,
    CategoryCreateDTO,
    CategoryDTO,
    LedgerTransactionDTO,
    ReapplyRulesResponseDTO,
    RuleCreateDTO,
    RulePatchDTO,
    RulePreviewRequestDTO,
    RulePreviewResponseDTO,
    TransactionCategoryOverrideDTO,
)
from parser.db import ExpenseTrackerDB, _UNSET
from parser.exceptions import (
    CategoryAlreadyExistsError,
    CategoryNotFoundError,
    RuleNotFoundError,
    TransactionNotFoundError,
)

router = APIRouter(tags=["categorization"])


def _err(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content=ApiErrorDTO(error_code=code, message=message).model_dump(),
    )


@router.get("/categories", response_model=list[CategoryDTO])
def list_categories(db: ExpenseTrackerDB = Depends(get_db)) -> list[CategoryDTO]:
    return [CategoryDTO.from_record(r) for r in db.list_categories()]


@router.post(
    "/categories",
    response_model=CategoryDTO,
    status_code=status.HTTP_201_CREATED,
)
def create_category(
    payload: CategoryCreateDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> CategoryDTO | JSONResponse:
    try:
        rec = db.create_category(
            name=payload.name,
            default_entry_kind=payload.default_entry_kind,
            color_hex=payload.color_hex,
            is_spend=payload.is_spend,
            slug=payload.slug,
        )
    except CategoryAlreadyExistsError as exc:
        return _err(status.HTTP_409_CONFLICT, "CATEGORY_ALREADY_EXISTS", str(exc))
    except ValueError as exc:
        return _err(status.HTTP_422_UNPROCESSABLE_CONTENT, "VALIDATION_ERROR", str(exc))
    return CategoryDTO.from_record(rec)


@router.get("/rules", response_model=list[CategorizationRuleDTO])
def list_rules(db: ExpenseTrackerDB = Depends(get_db)) -> list[CategorizationRuleDTO]:
    return [CategorizationRuleDTO.from_record(r) for r in db.list_rules()]


@router.post(
    "/rules",
    response_model=CategorizationRuleDTO,
    status_code=status.HTTP_201_CREATED,
)
def create_rule(
    payload: RuleCreateDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> CategorizationRuleDTO | JSONResponse:
    try:
        rec = db.create_rule(
            name=payload.name,
            priority=payload.priority,
            match_field=payload.match_field,
            match_type=payload.match_type,
            pattern=payload.pattern,
            direction=payload.direction,
            bank_filter=payload.bank_filter,
            category_id=payload.category_id,
            entry_kind=payload.entry_kind,
            merchant_normalized=payload.merchant_normalized,
            is_active=payload.is_active,
        )
    except CategoryNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "CATEGORY_NOT_FOUND", str(exc))
    except ValueError as exc:
        return _err(status.HTTP_422_UNPROCESSABLE_CONTENT, "INVALID_RULE", str(exc))
    return CategorizationRuleDTO.from_record(rec)


@router.patch("/rules/{rule_id}", response_model=CategorizationRuleDTO)
def patch_rule(
    rule_id: int,
    payload: RulePatchDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> CategorizationRuleDTO | JSONResponse:
    fields = payload.model_fields_set
    try:
        rec = db.update_rule(
            rule_id,
            name=payload.name if "name" in fields else _UNSET,
            priority=payload.priority if "priority" in fields else _UNSET,
            match_field=payload.match_field if "match_field" in fields else _UNSET,
            match_type=payload.match_type if "match_type" in fields else _UNSET,
            pattern=payload.pattern if "pattern" in fields else _UNSET,
            direction=payload.direction if "direction" in fields else _UNSET,
            bank_filter=payload.bank_filter if "bank_filter" in fields else _UNSET,
            category_id=payload.category_id if "category_id" in fields else _UNSET,
            entry_kind=payload.entry_kind if "entry_kind" in fields else _UNSET,
            merchant_normalized=payload.merchant_normalized if "merchant_normalized" in fields else _UNSET,
            is_active=payload.is_active if "is_active" in fields else _UNSET,
        )
    except RuleNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "RULE_NOT_FOUND", str(exc))
    except CategoryNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "CATEGORY_NOT_FOUND", str(exc))
    except ValueError as exc:
        return _err(status.HTTP_422_UNPROCESSABLE_CONTENT, "INVALID_RULE", str(exc))
    return CategorizationRuleDTO.from_record(rec)


@router.delete(
    "/rules/{rule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_rule(
    rule_id: int,
    db: ExpenseTrackerDB = Depends(get_db),
) -> Response:
    try:
        db.delete_rule(rule_id)
    except RuleNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "RULE_NOT_FOUND", str(exc))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/rules/preview", response_model=RulePreviewResponseDTO)
def preview_rule(
    payload: RulePreviewRequestDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> RulePreviewResponseDTO | JSONResponse:
    """Dry-run a candidate rule against approved transactions without mutating the database."""
    try:
        result = db.preview_rule(
            priority=payload.priority,
            match_field=payload.match_field,
            match_type=payload.match_type,
            pattern=payload.pattern,
            direction=payload.direction,
            bank_filter=payload.bank_filter,
            category_id=payload.category_id,
            entry_kind=payload.entry_kind,
            merchant_normalized=payload.merchant_normalized,
            exclude_rule_id=payload.exclude_rule_id,
        )
    except CategoryNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "CATEGORY_NOT_FOUND", str(exc))
    except ValueError as exc:
        return _err(status.HTTP_422_UNPROCESSABLE_CONTENT, "INVALID_RULE", str(exc))
    return RulePreviewResponseDTO(**result)


@router.post("/rules/reapply", response_model=ReapplyRulesResponseDTO)
def reapply_rules(db: ExpenseTrackerDB = Depends(get_db)) -> ReapplyRulesResponseDTO:
    """Re-apply all active rules to approved ledger rows without manual overrides."""
    summary = db.reapply_rules_to_ledger()
    return ReapplyRulesResponseDTO(**summary)


@router.patch(
    "/ledger/transactions/{tx_id}/category",
    response_model=LedgerTransactionDTO,
)
def override_ledger_transaction_category(
    tx_id: int,
    payload: TransactionCategoryOverrideDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> LedgerTransactionDTO | JSONResponse:
    """Manually override an approved transaction's category/entry_kind or reset to auto-rules."""
    try:
        rec = db.override_transaction_category(
            tx_id,
            category_id=payload.category_id,
            entry_kind=payload.entry_kind,
            merchant_normalized=payload.merchant_normalized,
            reset_to_rule=payload.reset_to_rule,
        )
    except TransactionNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "TRANSACTION_NOT_FOUND", str(exc))
    except CategoryNotFoundError as exc:
        return _err(status.HTTP_404_NOT_FOUND, "CATEGORY_NOT_FOUND", str(exc))
    except ValueError as exc:
        return _err(status.HTTP_422_UNPROCESSABLE_CONTENT, "VALIDATION_ERROR", str(exc))
    return LedgerTransactionDTO.from_record(rec)
