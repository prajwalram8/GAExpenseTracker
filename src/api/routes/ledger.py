"""FastAPI read-only routes for inspecting committed approved ledger transactions."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from api.dependencies import get_db
from api.schemas import LedgerListResponseDTO, LedgerTransactionDTO, _fmt_dec
from parser.db import ExpenseTrackerDB

router = APIRouter(tags=["ledger"])


@router.get("/ledger/transactions", response_model=LedgerListResponseDTO)
def list_ledger_transactions(
    statement_id: int | None = Query(default=None),
    bank_name: str | None = Query(default=None),
    category_id: int | None = Query(default=None),
    entry_kind: str | None = Query(default=None),
    uncategorized_only: bool = Query(default=False),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: ExpenseTrackerDB = Depends(get_db),
) -> LedgerListResponseDTO:
    """Return paginated approved ledger transactions with exact decimal-string totals."""
    result = db.list_approved_transactions(
        statement_id=statement_id,
        bank_name=bank_name,
        category_id=category_id,
        entry_kind=entry_kind,
        uncategorized_only=uncategorized_only,
        date_from=date_from,
        date_to=date_to,
        search=search,
        limit=limit,
        offset=offset,
    )
    return LedgerListResponseDTO(
        items=[LedgerTransactionDTO.from_record(r) for r in result["items"]],
        total_count=int(result["total_count"]),
        total_debits=_fmt_dec(result["total_debits"]),
        total_credits=_fmt_dec(result["total_credits"]),
        net_amount=_fmt_dec(result["net_amount"]),
        real_spend=_fmt_dec(result["real_spend"]),
        card_payments=_fmt_dec(result["card_payments"]),
        refunds_credits=_fmt_dec(result["refunds_credits"]),
    )
