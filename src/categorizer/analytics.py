"""Exact-Decimal consumer insight analytics over the approved SQLite transactions ledger."""

from __future__ import annotations

from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from typing import TYPE_CHECKING, Any

from parser.models import minor_units_to_decimal, normalize_date

if TYPE_CHECKING:
    from parser.db import ExpenseTrackerDB

_HUNDRED = Decimal("100")
_PCT_Q = Decimal("0.1")
_MONEY_Q = Decimal("0.01")
_OUTLIER_FACTOR = Decimal("2.5")
_RECURRING_TOLERANCE = Decimal("0.15")


def _fmt_dec(val: Decimal) -> str:
    return format(val, "f")


def _pct(part: Decimal, whole: Decimal) -> str:
    if whole <= Decimal("0"):
        return "0.0"
    ratio = (part * _HUNDRED / whole).quantize(_PCT_Q, rounding=ROUND_HALF_UP)
    return format(ratio, "f")


def _quantize_money(val: Decimal, minor_units: int = 2) -> Decimal:
    q = Decimal(10) ** (-minor_units)
    return val.quantize(q, rounding=ROUND_HALF_UP)


def build_dashboard_insights(
    db: ExpenseTrackerDB,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    bank_name: str | None = None,
    currency: str | None = None,
) -> dict[str, Any]:
    """Compute exact-Decimal consumer insights from approved `transactions`.

    Accounting definition:
      - Gross Spend      = SUM(debit) where entry_kind IN ('EXPENSE', 'FEE_INTEREST')
      - Refunds          = SUM(credit) where entry_kind = 'REFUND'
      - Net Spend        = Gross Spend - Refunds
      - Card Payments    = SUM(credit) where entry_kind = 'CARD_PAYMENT' (excluded from spend)
      - Cashback         = SUM(credit) where entry_kind = 'CASHBACK' (excluded from spend)
      - EPP Adjustments  = tracked separately and excluded from spend
    """
    conn = db.connection

    # Discover available currencies & banks across all approved transactions for UI filters.
    avail_currencies = [
        str(r["currency"])
        for r in conn.execute(
            """
            SELECT DISTINCT s.currency
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            ORDER BY s.currency ASC
            """
        ).fetchall()
    ]
    avail_banks = [
        str(r["bank_name"])
        for r in conn.execute(
            """
            SELECT DISTINCT s.bank_name
            FROM transactions t
            JOIN statements s ON s.id = t.statement_id
            WHERE s.bank_name IS NOT NULL
            ORDER BY s.bank_name ASC
            """
        ).fetchall()
    ]

    # Pick active currency cleanly so multi-currency rows are never blindly summed together.
    active_currency = currency.upper() if currency else (avail_currencies[0] if avail_currencies else "AED")

    clauses: list[str] = ["s.currency = ?"]
    params: list[Any] = [active_currency]

    if date_from:
        clauses.append("t.transaction_date >= ?")
        params.append(normalize_date(date_from))
    if date_to:
        clauses.append("t.transaction_date <= ?")
        params.append(normalize_date(date_to))
    if bank_name:
        clauses.append("s.bank_name = ?")
        params.append(bank_name)

    where_sql = f"WHERE {' AND '.join(clauses)}"

    rows = conn.execute(
        f"""
        SELECT
            t.id,
            t.statement_id,
            t.transaction_date,
            t.description,
            t.debit_minor,
            t.credit_minor,
            t.entry_kind,
            t.merchant_normalized,
            t.category_id,
            s.bank_name,
            s.currency,
            s.currency_minor_units,
            COALESCE(c.slug, 'uncategorized') AS category_slug,
            COALESCE(c.name, 'Uncategorized') AS category_name,
            COALESCE(c.color_hex, '#94a3b8') AS category_color
        FROM transactions t
        JOIN statements s ON s.id = t.statement_id
        LEFT JOIN categories c ON c.id = t.category_id
        {where_sql}
        ORDER BY t.transaction_date ASC, t.id ASC
        """,
        params,
    ).fetchall()

    minor = int(rows[0]["currency_minor_units"]) if rows else 2
    zero = minor_units_to_decimal(0, minor)

    gross_spend_minor = 0
    refunds_minor = 0
    fees_interest_minor = 0
    cashback_minor = 0
    card_payments_minor = 0
    spend_tx_count = 0
    uncategorized_count = 0

    monthly_agg: dict[str, dict[str, int]] = defaultdict(
        lambda: {
            "gross": 0,
            "refunds": 0,
            "fees": 0,
            "payments": 0,
            "cashback": 0,
            "tx_count": 0,
        }
    )
    cat_agg: dict[tuple[int | None, str, str, str], dict[str, int]] = defaultdict(
        lambda: {"net": 0, "tx_count": 0}
    )
    monthly_cat_agg: dict[str, dict[tuple[int | None, str, str, str], int]] = defaultdict(
        lambda: defaultdict(int)
    )
    merchant_agg: dict[str, dict[str, Any]] = {}
    bank_agg: dict[str, dict[str, int]] = defaultdict(
        lambda: {"net": 0, "fees": 0, "cashback": 0, "payments": 0, "tx_count": 0}
    )

    # For recurring detection & category outlier detection (EXPENSE rows only).
    merchant_monthly: dict[str, dict[str, Any]] = {}
    category_expense_rows: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for r in rows:
        kind = str(r["entry_kind"])
        debit_m = int(r["debit_minor"])
        credit_m = int(r["credit_minor"])
        month = str(r["transaction_date"])[:7]
        bank = str(r["bank_name"] or "Unknown Bank")
        cat_id = int(r["category_id"]) if r["category_id"] is not None else None
        cat_slug = str(r["category_slug"])
        cat_name = str(r["category_name"])
        cat_color = str(r["category_color"])
        merchant = str(r["merchant_normalized"] or r["description"]).strip()

        if cat_slug == "uncategorized" and kind in ("EXPENSE", "REFUND"):
            uncategorized_count += 1

        if kind == "EXPENSE":
            gross_spend_minor += debit_m
            spend_tx_count += 1
            monthly_agg[month]["gross"] += debit_m
            monthly_agg[month]["tx_count"] += 1
            cat_key = (cat_id, cat_slug, cat_name, cat_color)
            cat_agg[cat_key]["net"] += debit_m
            cat_agg[cat_key]["tx_count"] += 1
            monthly_cat_agg[month][cat_key] += debit_m
            bank_agg[bank]["net"] += debit_m
            bank_agg[bank]["tx_count"] += 1

            m_entry = merchant_agg.setdefault(
                merchant,
                {
                    "merchant": merchant,
                    "category_name": cat_name,
                    "category_color": cat_color,
                    "net_minor": 0,
                    "tx_count": 0,
                    "last_date": str(r["transaction_date"]),
                },
            )
            m_entry["net_minor"] += debit_m
            m_entry["tx_count"] += 1
            m_entry["last_date"] = max(m_entry["last_date"], str(r["transaction_date"]))

            rec_entry = merchant_monthly.setdefault(
                merchant,
                {
                    "merchant": merchant,
                    "category_name": cat_name,
                    "months": set(),
                    "amounts": [],
                    "last_date": str(r["transaction_date"]),
                },
            )
            rec_entry["months"].add(month)
            rec_entry["amounts"].append(debit_m)
            rec_entry["last_date"] = max(rec_entry["last_date"], str(r["transaction_date"]))

            category_expense_rows[cat_name].append(
                {
                    "transaction_id": int(r["id"]),
                    "transaction_date": str(r["transaction_date"]),
                    "merchant": merchant,
                    "description": str(r["description"]),
                    "category_name": cat_name,
                    "bank_name": bank,
                    "amount_minor": debit_m,
                }
            )

        elif kind == "FEE_INTEREST":
            gross_spend_minor += debit_m
            fees_interest_minor += debit_m
            spend_tx_count += 1
            monthly_agg[month]["gross"] += debit_m
            monthly_agg[month]["fees"] += debit_m
            monthly_agg[month]["tx_count"] += 1
            cat_key = (cat_id, cat_slug, cat_name, cat_color)
            cat_agg[cat_key]["net"] += debit_m
            cat_agg[cat_key]["tx_count"] += 1
            monthly_cat_agg[month][cat_key] += debit_m
            bank_agg[bank]["net"] += debit_m
            bank_agg[bank]["fees"] += debit_m
            bank_agg[bank]["tx_count"] += 1

        elif kind == "REFUND":
            refunds_minor += credit_m
            spend_tx_count += 1
            monthly_agg[month]["refunds"] += credit_m
            monthly_agg[month]["tx_count"] += 1
            cat_key = (cat_id, cat_slug, cat_name, cat_color)
            cat_agg[cat_key]["net"] -= credit_m
            cat_agg[cat_key]["tx_count"] += 1
            monthly_cat_agg[month][cat_key] -= credit_m
            bank_agg[bank]["net"] -= credit_m
            bank_agg[bank]["tx_count"] += 1

            if merchant in merchant_agg:
                merchant_agg[merchant]["net_minor"] -= credit_m
                merchant_agg[merchant]["tx_count"] += 1

        elif kind == "CARD_PAYMENT":
            card_payments_minor += credit_m
            monthly_agg[month]["payments"] += credit_m
            bank_agg[bank]["payments"] += credit_m

        elif kind == "CASHBACK":
            cashback_minor += credit_m
            monthly_agg[month]["cashback"] += credit_m
            bank_agg[bank]["cashback"] += credit_m

    net_spend_minor = gross_spend_minor - refunds_minor
    net_spend_dec = minor_units_to_decimal(net_spend_minor, minor)

    # Monthly trend with exact Decimal MoM delta & %.
    monthly_trend: list[dict[str, Any]] = []
    prev_net_dec: Decimal | None = None
    for month in sorted(monthly_agg.keys()):
        m_data = monthly_agg[month]
        m_gross = minor_units_to_decimal(m_data["gross"], minor)
        m_refunds = minor_units_to_decimal(m_data["refunds"], minor)
        m_fees = minor_units_to_decimal(m_data["fees"], minor)
        m_net = m_gross - m_refunds
        m_payments = minor_units_to_decimal(m_data["payments"], minor)
        m_cashback = minor_units_to_decimal(m_data["cashback"], minor)

        mom_amount: str | None = None
        mom_pct: str | None = None
        if prev_net_dec is not None:
            delta = m_net - prev_net_dec
            mom_amount = _fmt_dec(delta)
            if prev_net_dec > zero:
                pct_val = (delta * _HUNDRED / prev_net_dec).quantize(
                    _PCT_Q, rounding=ROUND_HALF_UP
                )
                mom_pct = format(pct_val, "f")

        monthly_trend.append(
            {
                "month": month,
                "gross_spend": _fmt_dec(m_gross),
                "refunds": _fmt_dec(m_refunds),
                "fees_interest": _fmt_dec(m_fees),
                "net_spend": _fmt_dec(m_net),
                "net_spend_minor": m_data["gross"] - m_data["refunds"],
                "card_payments": _fmt_dec(m_payments),
                "cashback": _fmt_dec(m_cashback),
                "tx_count": m_data["tx_count"],
                "mom_change_amount": mom_amount,
                "mom_change_pct": mom_pct,
            }
        )
        prev_net_dec = m_net

    # Category breakdown sorted by net spend DESC.
    category_breakdown: list[dict[str, Any]] = []
    for (cat_id, cat_slug, cat_name, cat_color), c_data in sorted(
        cat_agg.items(), key=lambda kv: kv[1]["net"], reverse=True
    ):
        c_net = minor_units_to_decimal(c_data["net"], minor)
        category_breakdown.append(
            {
                "category_id": cat_id,
                "slug": cat_slug,
                "name": cat_name,
                "color_hex": cat_color,
                "net_spend": _fmt_dec(c_net),
                "net_spend_minor": c_data["net"],
                "tx_count": c_data["tx_count"],
                "share_pct": _pct(c_net, net_spend_dec) if c_net > zero else "0.0",
            }
        )

    # Top merchants (top 12 by net spend).
    top_merchants: list[dict[str, Any]] = []
    for m_item in sorted(
        merchant_agg.values(), key=lambda x: x["net_minor"], reverse=True
    )[:12]:
        m_net = minor_units_to_decimal(m_item["net_minor"], minor)
        avg = (
            _quantize_money(m_net / Decimal(m_item["tx_count"]), minor)
            if m_item["tx_count"] > 0
            else zero
        )
        top_merchants.append(
            {
                "merchant": m_item["merchant"],
                "category_name": m_item["category_name"],
                "category_color": m_item["category_color"],
                "net_spend": _fmt_dec(m_net),
                "tx_count": m_item["tx_count"],
                "avg_amount": _fmt_dec(avg),
                "last_date": m_item["last_date"],
            }
        )

    # Bank / Card comparison (Cashback vs. Fees & Interest).
    bank_comparison: list[dict[str, Any]] = []
    for b_name, b_data in sorted(
        bank_agg.items(), key=lambda kv: kv[1]["net"], reverse=True
    ):
        b_net = minor_units_to_decimal(b_data["net"], minor)
        b_fees = minor_units_to_decimal(b_data["fees"], minor)
        b_cashback = minor_units_to_decimal(b_data["cashback"], minor)
        b_benefit = b_cashback - b_fees
        b_payments = minor_units_to_decimal(b_data["payments"], minor)
        bank_comparison.append(
            {
                "bank_name": b_name,
                "net_spend": _fmt_dec(b_net),
                "fees_interest": _fmt_dec(b_fees),
                "cashback": _fmt_dec(b_cashback),
                "net_benefit": _fmt_dec(b_benefit),
                "card_payments": _fmt_dec(b_payments),
                "tx_count": b_data["tx_count"],
            }
        )

    # Recurring charges: EXPENSE merchant appearing in >= 2 distinct calendar months
    # with consistent billing amounts (max spread <= 15% of average).
    recurring_charges: list[dict[str, Any]] = []
    for rec in merchant_monthly.values():
        months_count = len(rec["months"])
        amounts: list[int] = rec["amounts"]
        if months_count < 2 or not amounts:
            continue
        avg_minor = Decimal(sum(amounts)) / Decimal(len(amounts))
        if avg_minor <= Decimal("0"):
            continue
        max_dev = max(abs(Decimal(a) - avg_minor) / avg_minor for a in amounts)
        if max_dev <= _RECURRING_TOLERANCE:
            typical_dec = _quantize_money(
                minor_units_to_decimal(sum(amounts), minor) / Decimal(len(amounts)),
                minor,
            )
            total_dec = minor_units_to_decimal(sum(amounts), minor)
            recurring_charges.append(
                {
                    "merchant": rec["merchant"],
                    "category_name": rec["category_name"],
                    "months_seen": months_count,
                    "typical_amount": _fmt_dec(typical_dec),
                    "total_spent": _fmt_dec(total_dec),
                    "last_date": rec["last_date"],
                }
            )
    recurring_charges.sort(
        key=lambda x: (x["months_seen"], Decimal(x["total_spent"])), reverse=True
    )

    # Spending outliers: single EXPENSE >= 2.5x category average (when category has >= 3 txns).
    outliers: list[dict[str, Any]] = []
    for cat_name, tx_list in category_expense_rows.items():
        if len(tx_list) < 3:
            continue
        cat_avg_minor = Decimal(sum(t["amount_minor"] for t in tx_list)) / Decimal(
            len(tx_list)
        )
        if cat_avg_minor <= Decimal("0"):
            continue
        threshold = cat_avg_minor * _OUTLIER_FACTOR
        cat_avg_dec = _quantize_money(
            minor_units_to_decimal(
                sum(t["amount_minor"] for t in tx_list), minor
            )
            / Decimal(len(tx_list)),
            minor,
        )
        for tx in tx_list:
            if Decimal(tx["amount_minor"]) >= threshold:
                amt_dec = minor_units_to_decimal(tx["amount_minor"], minor)
                ratio = (Decimal(tx["amount_minor"]) / cat_avg_minor).quantize(
                    _PCT_Q, rounding=ROUND_HALF_UP
                )
                outliers.append(
                    {
                        "transaction_id": tx["transaction_id"],
                        "transaction_date": tx["transaction_date"],
                        "merchant": tx["merchant"],
                        "description": tx["description"],
                        "category_name": cat_name,
                        "bank_name": tx["bank_name"],
                        "amount": _fmt_dec(amt_dec),
                        "category_avg": _fmt_dec(cat_avg_dec),
                        "multiple_of_avg": format(ratio, "f"),
                    }
                )
    outliers.sort(key=lambda x: Decimal(x["amount"]), reverse=True)

    # Period-over-period comparisons (latest month vs prior month, 3-month average, top category mover).
    latest_month: str | None = None
    latest_month_spend = zero
    previous_month: str | None = None
    previous_month_spend: str | None = None
    mom_delta_amount: str | None = None
    mom_delta_pct: str | None = None
    three_month_avg_spend: str | None = None
    vs_three_month_avg_amount: str | None = None
    vs_three_month_avg_pct: str | None = None
    months_in_average = 0
    top_mover: dict[str, Any] | None = None

    if monthly_trend:
        latest_pt = monthly_trend[-1]
        latest_month = latest_pt["month"]
        latest_month_spend = Decimal(latest_pt["net_spend"])
        mom_delta_amount = latest_pt["mom_change_amount"]
        mom_delta_pct = latest_pt["mom_change_pct"]

        if len(monthly_trend) >= 2:
            prev_pt = monthly_trend[-2]
            previous_month = prev_pt["month"]
            previous_month_spend = prev_pt["net_spend"]

            # 3-month rolling average over the most recent up-to-3 months.
            window = monthly_trend[-3:]
            months_in_average = len(window)
            window_sum = sum((Decimal(p["net_spend"]) for p in window), zero)
            avg_dec = _quantize_money(window_sum / Decimal(months_in_average), minor)
            three_month_avg_spend = _fmt_dec(avg_dec)
            vs_avg_delta = latest_month_spend - avg_dec
            vs_three_month_avg_amount = _fmt_dec(vs_avg_delta)
            if avg_dec > zero:
                vs_avg_pct = (vs_avg_delta * _HUNDRED / avg_dec).quantize(
                    _PCT_Q, rounding=ROUND_HALF_UP
                )
                vs_three_month_avg_pct = format(vs_avg_pct, "f")

            # Top category mover between latest_month and previous_month.
            curr_cats = monthly_cat_agg.get(latest_month, {})
            prev_cats = monthly_cat_agg.get(previous_month, {})
            all_cat_keys = set(curr_cats.keys()) | set(prev_cats.keys())
            best_key: tuple[int | None, str, str, str] | None = None
            best_abs_delta = -1
            for ck in all_cat_keys:
                c_minor = curr_cats.get(ck, 0)
                p_minor = prev_cats.get(ck, 0)
                diff_minor = c_minor - p_minor
                if abs(diff_minor) > best_abs_delta and diff_minor != 0:
                    best_abs_delta = abs(diff_minor)
                    best_key = ck

            if best_key is not None:
                c_id, _c_slug, c_name, c_color = best_key
                c_dec = minor_units_to_decimal(curr_cats.get(best_key, 0), minor)
                p_dec = minor_units_to_decimal(prev_cats.get(best_key, 0), minor)
                d_dec = c_dec - p_dec
                d_pct: str | None = None
                if p_dec > zero:
                    d_pct = format(
                        (d_dec * _HUNDRED / p_dec).quantize(_PCT_Q, rounding=ROUND_HALF_UP),
                        "f",
                    )
                top_mover = {
                    "category_id": c_id,
                    "category_name": c_name,
                    "category_color": c_color,
                    "current_month": latest_month,
                    "previous_month": previous_month,
                    "current_spend": _fmt_dec(c_dec),
                    "previous_spend": _fmt_dec(p_dec),
                    "delta_amount": _fmt_dec(d_dec),
                    "delta_pct": d_pct,
                }

    return {
        "kpis": {
            "currency": active_currency,
            "net_spend": _fmt_dec(net_spend_dec),
            "gross_spend": _fmt_dec(minor_units_to_decimal(gross_spend_minor, minor)),
            "total_refunds": _fmt_dec(minor_units_to_decimal(refunds_minor, minor)),
            "total_fees_interest": _fmt_dec(
                minor_units_to_decimal(fees_interest_minor, minor)
            ),
            "total_cashback": _fmt_dec(minor_units_to_decimal(cashback_minor, minor)),
            "total_card_payments": _fmt_dec(
                minor_units_to_decimal(card_payments_minor, minor)
            ),
            "transaction_count": len(rows),
            "spend_transaction_count": spend_tx_count,
            "uncategorized_count": uncategorized_count,
        },
        "comparisons": {
            "latest_month": latest_month,
            "latest_month_spend": _fmt_dec(latest_month_spend),
            "previous_month": previous_month,
            "previous_month_spend": previous_month_spend,
            "mom_delta_amount": mom_delta_amount,
            "mom_delta_pct": mom_delta_pct,
            "three_month_avg_spend": three_month_avg_spend,
            "vs_three_month_avg_amount": vs_three_month_avg_amount,
            "vs_three_month_avg_pct": vs_three_month_avg_pct,
            "months_in_average": months_in_average,
            "top_mover": top_mover,
        },
        "available_currencies": avail_currencies,
        "available_banks": avail_banks,
        "monthly_trend": monthly_trend,
        "category_breakdown": category_breakdown,
        "top_merchants": top_merchants,
        "bank_comparison": bank_comparison,
        "recurring_charges": recurring_charges[:10],
        "outliers": outliers[:10],
    }
