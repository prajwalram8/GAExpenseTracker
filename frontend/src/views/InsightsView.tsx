import { useEffect, useState } from 'react';
import {
  buildLedgerExportCsvUrl,
  getInsightsDashboard,
} from '../api/client';
import type { DashboardInsights, MonthlyTrendPoint } from '../api/types';

interface InsightsViewProps {
  refreshToken: number;
  onDrillToLedger: (opts: {
    categoryId?: number | null;
    uncategorizedOnly?: boolean;
    bankName?: string;
  }) => void;
}

function MonthlyTrendChart({
  points,
  currency,
}: {
  points: MonthlyTrendPoint[];
  currency: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="empty-state" style={{ padding: 28 }}>
        Approve at least one statement to view your monthly spending trend.
      </div>
    );
  }

  const maxMinor = Math.max(1, ...points.map((p) => Math.max(0, p.net_spend_minor)));
  const chartWidth = Math.max(560, points.length * 92);
  const chartHeight = 220;
  const padTop = 30;
  const padBottom = 38;
  const padX = 28;
  const plotHeight = chartHeight - padTop - padBottom;
  const slotWidth = (chartWidth - padX * 2) / points.length;
  const barWidth = Math.min(48, Math.max(22, slotWidth * 0.54));

  const activePoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div>
      <div className="chart-header-meta">
        <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
          Grouped by <span className="mono">transaction_date</span> · Excludes card bill
          payments, EPP conversions &amp; cashback
        </span>
        {activePoint && (
          <span className="mono" style={{ fontSize: 12, color: 'var(--ink-primary)' }}>
            {activePoint.month}: <strong>{activePoint.net_spend} {currency}</strong>{' '}
            ({activePoint.tx_count} txns
            {activePoint.mom_change_pct !== null
              ? ` · MoM ${activePoint.mom_change_pct.startsWith('-') ? '' : '+'}${activePoint.mom_change_pct}%`
              : ''}
            )
          </span>
        )}
      </div>

      <div className="chart-scroll">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="trend-svg"
          role="img"
          aria-label="Monthly net spend bar chart"
        >
          {/* Baseline */}
          <line
            x1={padX}
            y1={padTop + plotHeight}
            x2={chartWidth - padX}
            y2={padTop + plotHeight}
            stroke="var(--border-strong)"
            strokeWidth="1"
          />
          {/* Mid guide line */}
          <line
            x1={padX}
            y1={padTop + plotHeight / 2}
            x2={chartWidth - padX}
            y2={padTop + plotHeight / 2}
            stroke="var(--border-subtle)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />

          {points.map((pt, idx) => {
            const safeMinor = Math.max(0, pt.net_spend_minor);
            const h = Math.max(3, Math.round((safeMinor / maxMinor) * plotHeight));
            const x = padX + idx * slotWidth + (slotWidth - barWidth) / 2;
            const y = padTop + plotHeight - h;
            const isHovered = hoveredIdx === idx;
            return (
              <g
                key={pt.month}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={h}
                  rx={5}
                  fill={isHovered ? 'var(--accent-primary-hover)' : 'var(--accent-primary)'}
                  opacity={hoveredIdx === null || isHovered ? 1 : 0.65}
                />
                <text
                  x={x + barWidth / 2}
                  y={y - 7}
                  textAnchor="middle"
                  className="svg-val-label"
                >
                  {pt.net_spend}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={padTop + plotHeight + 18}
                  textAnchor="middle"
                  className="svg-axis-label"
                >
                  {pt.month}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function InsightsView({
  refreshToken,
  onDrillToLedger,
}: InsightsViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [bankFilter, setBankFilter] = useState('');
  const [currency, setCurrency] = useState('');

  const [data, setData] = useState<DashboardInsights | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    getInsightsDashboard({
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      bank_name: bankFilter || undefined,
      currency: currency || undefined,
    })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load insights.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dateFrom, dateTo, bankFilter, currency, refreshToken]);

  const kpis = data?.kpis;
  const exportUrl = buildLedgerExportCsvUrl({
    bank_name: bankFilter || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
  });

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Consumer Insight Dashboard</h1>
          <p className="page-lead">
            Exact integer-minor-unit spending analytics over approved transactions, with
            card bill payments and EPP transfers cleanly separated from real spend.
          </p>
        </div>
        <a
          id="btn-insights-export-csv"
          href={exportUrl}
          download="approved_ledger_export.csv"
          className="btn"
          style={{ textDecoration: 'none' }}
        >
          Export Categorized CSV
        </a>
      </div>

      {/* Filter Bar */}
      <section className="surface surface-pad">
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <select
            id="insights-bank-filter"
            className="select"
            value={bankFilter}
            onChange={(e) => setBankFilter(e.target.value)}
          >
            <option value="">All Banks / Cards</option>
            {(data?.available_banks ?? []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            id="insights-currency-filter"
            className="select mono"
            value={currency || kpis?.currency || ''}
            onChange={(e) => setCurrency(e.target.value)}
          >
            {(data?.available_currencies.length ? data.available_currencies : ['AED']).map(
              (c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ),
            )}
          </select>

          <input
            id="insights-date-from"
            type="date"
            className="input mono"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
          />
          <input
            id="insights-date-to"
            type="date"
            className="input mono"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
          />

          {(bankFilter || dateFrom || dateTo || currency) && (
            <button
              type="button"
              id="insights-reset-filters"
              className="btn btn-sm"
              onClick={() => {
                setBankFilter('');
                setDateFrom('');
                setDateTo('');
                setCurrency('');
              }}
            >
              Reset Filters
            </button>
          )}
        </div>
      </section>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}
      {loading && !data && (
        <div className="surface surface-pad empty-state">Computing exact insights…</div>
      )}

      {data && kpis && (
        <>
          {/* 5-Card KPI Strip */}
          <div className="kpi-grid">
            <div className="surface kpi-card">
              <div className="recon-label">Net Consumer Spend ({kpis.currency})</div>
              <div className="kpi-value">{kpis.net_spend}</div>
              <div className="kpi-sub">
                Gross {kpis.gross_spend} − Refunds {kpis.total_refunds} ·{' '}
                {kpis.spend_transaction_count} rows
              </div>
            </div>

            <div className="surface kpi-card">
              <div className="recon-label">Fees &amp; Interest ({kpis.currency})</div>
              <div className="kpi-value amt-debit">{kpis.total_fees_interest}</div>
              <div className="kpi-sub">Included in Net Spend</div>
            </div>

            <div className="surface kpi-card">
              <div className="recon-label">Cashback Redeemed ({kpis.currency})</div>
              <div className="kpi-value amt-credit">{kpis.total_cashback}</div>
              <div className="kpi-sub">Excluded from Spend</div>
            </div>

            <div className="surface kpi-card">
              <div className="recon-label">Card Payments ({kpis.currency})</div>
              <div className="kpi-value">{kpis.total_card_payments}</div>
              <div className="kpi-sub">Neutralized from Spend</div>
            </div>

            <button
              type="button"
              id="kpi-uncategorized-btn"
              className={`surface kpi-card kpi-card-btn${
                kpis.uncategorized_count > 0 ? ' kpi-warn' : ''
              }`}
              onClick={() =>
                onDrillToLedger({
                  uncategorizedOnly: true,
                  bankName: bankFilter || undefined,
                })
              }
            >
              <div className="recon-label">Uncategorized Spend</div>
              <div className="kpi-value">{kpis.uncategorized_count}</div>
              <div className="kpi-sub">Click to review in Ledger →</div>
            </button>
          </div>

          {/* Monthly Trend SVG Chart */}
          <section className="surface surface-pad">
            <h2 className="section-heading">Monthly Net Spend Trend ({kpis.currency})</h2>
            <MonthlyTrendChart points={data.monthly_trend} currency={kpis.currency} />
          </section>

          {/* Two-Column: Category Breakdown + Card / Bank Comparison */}
          <div className="insights-two-col">
            <section className="surface surface-pad">
              <div className="section-heading">
                <span>Spend by Category</span>
                <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--ink-muted)' }}>
                  Click any category to inspect rows
                </span>
              </div>
              {data.category_breakdown.length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  No categorized spending in this range.
                </div>
              ) : (
                <div className="cat-bars">
                  {data.category_breakdown.map((cat) => (
                    <button
                      key={cat.slug}
                      type="button"
                      className="cat-bar-row"
                      onClick={() =>
                        onDrillToLedger({
                          categoryId: cat.category_id,
                          bankName: bankFilter || undefined,
                        })
                      }
                    >
                      <div className="cat-bar-top">
                        <span className="cat-label">
                          <span
                            className="cat-dot"
                            style={{ backgroundColor: cat.color_hex }}
                          />
                          {cat.name}
                          <span className="cat-tx-count">({cat.tx_count})</span>
                        </span>
                        <span className="mono">
                          <strong>{cat.net_spend}</strong>{' '}
                          <span style={{ color: 'var(--ink-muted)', fontSize: 11 }}>
                            {cat.share_pct}%
                          </span>
                        </span>
                      </div>
                      <div className="cat-track">
                        <div
                          className="cat-fill"
                          style={{
                            width: `${Math.min(100, Math.max(2, Number(cat.share_pct)))}%`,
                            backgroundColor: cat.color_hex,
                          }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="surface surface-pad">
              <h2 className="section-heading">
                Card / Bank Comparison (Cashback vs. Fees)
              </h2>
              {data.bank_comparison.length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  No bank data in this range.
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Bank</th>
                        <th className="num">Net Spend</th>
                        <th className="num">Fees</th>
                        <th className="num">Cashback</th>
                        <th className="num">Net Benefit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.bank_comparison.map((row) => {
                        const negativeBenefit = row.net_benefit.startsWith('-');
                        return (
                          <tr key={row.bank_name}>
                            <td>
                              <strong>{row.bank_name}</strong>
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                {row.tx_count} spend txns · Payments {row.card_payments}
                              </div>
                            </td>
                            <td className="num">{row.net_spend}</td>
                            <td className="num amt-debit">{row.fees_interest}</td>
                            <td className="num amt-credit">{row.cashback}</td>
                            <td
                              className={`num ${
                                negativeBenefit ? 'amt-debit' : 'amt-credit'
                              }`}
                            >
                              <strong>{row.net_benefit}</strong>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* Two-Column: Top Merchants + Recurring & Outliers */}
          <div className="insights-two-col">
            <section className="surface surface-pad">
              <h2 className="section-heading">Top Merchants</h2>
              {data.top_merchants.length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  No merchant spending in this range.
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Merchant</th>
                        <th>Category</th>
                        <th className="num">Txns</th>
                        <th className="num">Avg</th>
                        <th className="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.top_merchants.map((m) => (
                        <tr key={m.merchant}>
                          <td>
                            <strong>{m.merchant}</strong>
                          </td>
                          <td>
                            <span className="cat-pill-inline">
                              <span
                                className="cat-dot"
                                style={{ backgroundColor: m.category_color }}
                              />
                              {m.category_name}
                            </span>
                          </td>
                          <td className="num">{m.tx_count}</td>
                          <td className="num">{m.avg_amount}</td>
                          <td className="num">
                            <strong>{m.net_spend}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="surface surface-pad stack-gap">
              <div>
                <h2 className="section-heading">Detected Recurring Charges</h2>
                {data.recurring_charges.length === 0 ? (
                  <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', margin: 0 }}>
                    No multi-month recurring subscriptions detected yet (requires ≥ 2
                    months of approved statements).
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Merchant</th>
                          <th className="num">Months</th>
                          <th className="num">Typical</th>
                          <th className="num">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recurring_charges.map((rec) => (
                          <tr key={rec.merchant}>
                            <td>
                              <strong>{rec.merchant}</strong>
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                {rec.category_name} · Last {rec.last_date}
                              </div>
                            </td>
                            <td className="num">{rec.months_seen}</td>
                            <td className="num">{rec.typical_amount}</td>
                            <td className="num">{rec.total_spent}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h2 className="section-heading">Unusual Spending Spikes (≥ 2.5× Category Avg)</h2>
                {data.outliers.length === 0 ? (
                  <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', margin: 0 }}>
                    No unusual high-value outliers detected in the selected range.
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Merchant</th>
                          <th className="num">Amount</th>
                          <th className="num">vs. Avg</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.outliers.map((o) => (
                          <tr key={o.transaction_id}>
                            <td className="mono">{o.transaction_date}</td>
                            <td>
                              <strong>{o.merchant}</strong>
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                {o.category_name} · {o.bank_name}
                              </div>
                            </td>
                            <td className="num amt-debit">
                              <strong>{o.amount}</strong>
                            </td>
                            <td className="num">
                              <span className="badge badge-flag">
                                {o.multiple_of_avg}×
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
