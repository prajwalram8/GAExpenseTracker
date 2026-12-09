"""FastAPI routes for Phase 3 consumer insight analytics and categorized CSV export."""

from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from api.dependencies import get_db
from api.schemas import DashboardInsightsDTO, _fmt_dec
from categorizer.analytics import build_dashboard_insights
from parser.db import ExpenseTrackerDB

router = APIRouter(tags=["insights"])


@router.get("/insights/dashboard", response_model=DashboardInsightsDTO)
def get_insights_dashboard(
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    bank_name: str | None = Query(default=None),
    currency: str | None = Query(default=None),
    db: ExpenseTrackerDB = Depends(get_db),
) -> DashboardInsightsDTO:
    """Return exact-Decimal KPIs, monthly trends, category share, bank comparison, recurring & outliers."""
    payload = build_dashboard_insights(
        db,
        date_from=date_from,
        date_to=date_to,
        bank_name=bank_name,
        currency=currency,
    )
    return DashboardInsightsDTO(**payload)


@router.get("/ledger/export.csv")
def export_ledger_csv(
    statement_id: int | None = Query(default=None),
    bank_name: str | None = Query(default=None),
    category_id: int | None = Query(default=None),
    entry_kind: str | None = Query(default=None),
    uncategorized_only: bool = Query(default=False),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    search: str | None = Query(default=None),
    db: ExpenseTrackerDB = Depends(get_db),
) -> StreamingResponse:
    """Export filtered approved ledger transactions as an exact-Decimal CSV with PDF provenance."""
    result = db.list_approved_transactions(
        statement_id=statement_id,
        bank_name=bank_name,
        category_id=category_id,
        entry_kind=entry_kind,
        uncategorized_only=uncategorized_only,
        date_from=date_from,
        date_to=date_to,
        search=search,
        limit=100_000,
        offset=0,
    )

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "transaction_date",
            "post_date",
            "bank_name",
            "account_number_masked",
            "merchant",
            "description",
            "category",
            "entry_kind",
            "debit",
            "credit",
            "signed_amount",
            "currency",
            "reference",
            "statement_id",
            "page_number",
            "source_row_index",
            "is_manual_override",
        ]
    )

    for item in result["items"]:
        writer.writerow(
            [
                item["transaction_date"],
                item.get("post_date") or "",
                item.get("bank_name") or "",
                item.get("account_number_masked") or "",
                item.get("merchant_normalized") or "",
                item["description"],
                item.get("category_name", "Uncategorized"),
                item.get("entry_kind", "EXPENSE"),
                _fmt_dec(item["debit"]),
                _fmt_dec(item["credit"]),
                _fmt_dec(item["signed_amount"]),
                item["currency"],
                item.get("reference") or "",
                item["statement_id"],
                item["page_number"],
                item["source_row_index"],
                "true" if item.get("is_manual_override") else "false",
            ]
        )

    csv_bytes = buffer.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="approved_ledger_export.csv"'
        },
    )
