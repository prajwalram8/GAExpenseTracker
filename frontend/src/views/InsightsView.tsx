import { useEffect, useState } from 'react';
import {
  buildLedgerExportCsvUrl,
  getInsightsDashboard,
} from '../api/client';
import type {
  DashboardInsights,
  MonthlyTrendPoint,
  StatementSummary,
} from '../api/types';
import { DateRangeControl } from '../components/DateRangeControl';
import { KpiStatCard } from '../components/KpiStatCard';
import { ScrollableTable } from '../components/ScrollableTable';
import {
  type ComparabilityResult,
  computeFairDashboardComparisons,
} from '../utils/coverage';
import {
  formatMoney,
  formatMonthShort,
  getErrorMessage,
  isNegativeAmount,
  isZeroAmount,
} from '../utils/format';
import { categoryColorStyle } from '../utils/theme';

export interface LedgerDrillOptions {
  categoryId?: number | null;
  uncategorizedOnly?: boolean;
  bankName?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}

interface InsightsViewProps {
  statements?: StatementSummary[];
  refreshToken: number;
  onDrillToLedger: (opts: LedgerDrillOptions) => void;
  onNavigateTab: (tab: 'upload' | 'staging') => void;
}

function monthRange(yyyyMm: string): { from: string; to: string } {
  const year = parseInt(yyyyMm.slice(0, 4), 10);
  const month = parseInt(yyyyMm.slice(5, 7), 10);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    from: `${yyyyMm}-01`,
    to: `${yyyyMm}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatMinorLabel(minorVal: number): string {
  const isNeg = minorVal < 0;
  const abs = Math.abs(Math.round(minorVal));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const withCommas = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isNeg ? '−' : ''}${withCommas}.${frac}`;
}

function MonthlyTrendChart({
  points,
  currency,
  trendComparability,
  onSelectMonth,
}: {
  points: MonthlyTrendPoint[];
  currency: string;
  trendComparability: Map<string, ComparabilityResult & { pctHiddenLarge: boolean }>;
  onSelectMonth: (month: string) => void;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="empty-state" style={{ padding: 28 }}>
        Approve at least one statement to view your monthly spending trend.
      </div>
    );
  }

  const maxPosMinor = Math.max(0, ...points.map((p) => p.net_spend_minor));
  const minNegMinor = Math.min(0, ...points.map((p) => p.net_spend_minor));
  const hasNegative = minNegMinor < 0;
  const scaleMax = Math.max(100, maxPosMinor);
  const scaleMin = hasNegative ? Math.min(-100, minNegMinor) : 0;
  const span = scaleMax - scaleMin;

  const chartWidth = Math.max(760, points.length * 108);
  const chartHeight = 245;
  const padTop = 30;
  const padBottom = 40;
  const padLeft = 78;
  const padRight = 24;
  const plotHeight = chartHeight - padTop - padBottom;
  const plotWidth = chartWidth - padLeft - padRight;
  const baselineY = padTop + Math.round((scaleMax / span) * plotHeight);
  const midPosMinor = Math.round(scaleMax / 2);
  const midPosY = padTop + Math.round(((scaleMax - midPosMinor) / span) * plotHeight);

  const slotWidth = plotWidth / points.length;
  const barWidth = Math.min(54, Math.max(24, slotWidth * 0.48));

  const activePoint = activeIdx !== null ? points[activeIdx] : null;
  const activeComp = activePoint ? trendComparability.get(activePoint.month) : undefined;

  return (
    <div>
      <div className="chart-header-meta">
        <span
          style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}
          title="Transactions are grouped by transaction date; card bill payments, installment adjustments, and cashback are excluded from spend."
        >
          Click any month bar to inspect its transactions in the ledger.
        </span>
        {activePoint ? (
          <span className="mono" style={{ fontSize: 12, color: 'var(--ink-primary)' }}>
            <strong>{formatMonthShort(activePoint.month)}</strong>:{' '}
            {formatMoney(activePoint.net_spend)} {currency} ({activePoint.tx_count} rows
            {!isZeroAmount(activePoint.refunds)
              ? ` · Refunds ${formatMoney(activePoint.refunds)}`
              : ''}
            {!isZeroAmount(activePoint.fees_interest)
              ? ` · Fees ${formatMoney(activePoint.fees_interest)}`
              : ''}
            {activeComp?.comparable &&
            !activeComp.pctHiddenLarge &&
            activePoint.mom_change_pct !== null
              ? ` · ${isNegativeAmount(activePoint.mom_change_pct) ? '' : '+'}${activePoint.mom_change_pct}% MoM`
              : activeComp?.comparable &&
                  activeComp.pctHiddenLarge &&
                  activePoint.mom_change_amount !== null
                ? ` · ${formatMoney(activePoint.mom_change_amount, { sign: 'always' })} ${currency} MoM`
                : ''}
            )
          </span>
        ) : (
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            Hover or focus a bar for monthly breakdown
          </span>
        )}
      </div>

      <div className="chart-scroll">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="trend-svg"
          style={{ minWidth: points.length > 7 ? chartWidth : undefined }}
          role="img"
          aria-label="Monthly net spending bar chart"
        >
          {/* Top guide line (Max) */}
          <line
            x1={padLeft}
            y1={padTop}
            x2={chartWidth - padRight}
            y2={padTop}
            stroke="var(--border-subtle)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          <text x={padLeft - 8} y={padTop + 4} textAnchor="end" className="svg-grid-label">
            {formatMinorLabel(scaleMax)}
          </text>

          {/* Mid guide line */}
          <line
            x1={padLeft}
            y1={midPosY}
            x2={chartWidth - padRight}
            y2={midPosY}
            stroke="var(--border-subtle)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          <text x={padLeft - 8} y={midPosY + 4} textAnchor="end" className="svg-grid-label">
            {formatMinorLabel(midPosMinor)}
          </text>

          {/* Zero baseline */}
          <line
            x1={padLeft}
            y1={baselineY}
            x2={chartWidth - padRight}
            y2={baselineY}
            stroke="var(--border-strong)"
            strokeWidth="1.2"
          />
          <text x={padLeft - 8} y={baselineY + 4} textAnchor="end" className="svg-grid-label">
            0.00
          </text>

          {points.map((pt, idx) => {
            const isNeg = pt.net_spend_minor < 0;
            const rawH = Math.round((Math.abs(pt.net_spend_minor) / span) * plotHeight);
            const h = pt.net_spend_minor === 0 ? 2 : Math.max(4, rawH);
            const x = padLeft + idx * slotWidth + (slotWidth - barWidth) / 2;
            const y = isNeg ? baselineY : baselineY - h;
            const isHovered = activeIdx === idx;
            const barFill = isNeg
              ? 'var(--status-pass-fg)'
              : isHovered
                ? 'var(--accent-primary-hover)'
                : 'var(--accent-primary)';

            return (
              <g
                key={pt.month}
                role="button"
                tabIndex={0}
                aria-label={`${formatMonthShort(pt.month)}: ${formatMoney(pt.net_spend)} ${currency}, ${pt.tx_count} transactions. Press Enter to view in ledger.`}
                onMouseEnter={() => setActiveIdx(idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onFocus={() => setActiveIdx(idx)}
                onBlur={() => setActiveIdx(null)}
                onClick={() => onSelectMonth(pt.month)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectMonth(pt.month);
                  }
                }}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={h}
                  rx={5}
                  fill={barFill}
                  opacity={activeIdx === null || isHovered ? 1 : 0.65}
                />
                <text
                  x={x + barWidth / 2}
                  y={isNeg ? y + h + 13 : y - 7}
                  textAnchor="middle"
                  className="svg-val-label"
                >
                  {formatMoney(pt.net_spend)}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={chartHeight - 14}
                  textAnchor="middle"
                  className="svg-axis-label"
                >
                  {formatMonthShort(pt.month)}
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
  statements = [],
  refreshToken,
  onDrillToLedger,
  onNavigateTab,
}: InsightsViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [bankFilter, setBankFilter] = useState('');
  const [currency, setCurrency] = useState('');
  const [activePreset, setActivePreset] = useState<'all' | 'this_month' | 'last_3m' | 'ytd'>('all');

  const [data, setData] = useState<DashboardInsights | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorMsg(null);

    getInsightsDashboard(
      {
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        bank_name: bankFilter || undefined,
        currency: currency || undefined,
      },
      controller.signal,
    )
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMsg(getErrorMessage(err, 'Failed to load spending insights.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [dateFrom, dateTo, bankFilter, currency, refreshToken]);

  const kpis = data?.kpis;
  const cmp = data?.comparisons;
  const fair =
    data && kpis && cmp
      ? computeFairDashboardComparisons(statements, data.monthly_trend, cmp, {
          bankFilter,
          currency: currency || kpis.currency,
          dateFrom,
          dateTo,
        })
      : null;

  function applyPreset(preset: 'all' | 'this_month' | 'last_3m' | 'ytd') {
    setActivePreset(preset);
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    // Anchor presets to the latest complete (or available) month in the dataset.
    const latestMonth = fair?.latestMonth ?? data?.comparisons?.latest_month;
    const anchor = latestMonth
      ? new Date(
          parseInt(latestMonth.slice(0, 4), 10),
          parseInt(latestMonth.slice(5, 7), 10) - 1,
          1,
        )
      : new Date();

    const y = anchor.getFullYear();
    const m = anchor.getMonth(); // 0-indexed
    const endDate = new Date(y, m + 1, 0);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (preset === 'this_month') {
      setDateFrom(fmt(new Date(y, m, 1)));
      setDateTo(fmt(endDate));
    } else if (preset === 'last_3m') {
      setDateFrom(fmt(new Date(y, m - 2, 1)));
      setDateTo(fmt(endDate));
    } else if (preset === 'ytd') {
      setDateFrom(`${y}-01-01`);
      setDateTo(fmt(endDate));
    }
  }

  const exportUrl = buildLedgerExportCsvUrl({
    bank_name: bankFilter || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
  });

  function drillWithFilters(extra: LedgerDrillOptions) {
    onDrillToLedger({
      bankName: extra.bankName ?? (bankFilter || undefined),
      dateFrom: extra.dateFrom ?? (dateFrom || undefined),
      dateTo: extra.dateTo ?? (dateTo || undefined),
      categoryId: extra.categoryId,
      uncategorizedOnly: extra.uncategorizedOnly,
      search: extra.search,
    });
  }

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Spending Insights</h1>
          <p className="page-lead">
            Track how your real spending compares month-over-month, with card bill
            payments and installment transfers kept separate.
          </p>
        </div>
        <a
          id="btn-insights-export-csv"
          href={exportUrl}
          download="approved_ledger_export.csv"
          className="btn"
          style={{ textDecoration: 'none' }}
        >
          Export CSV
        </a>
      </div>

      {/* Filter Bar */}
      <section className="surface surface-pad">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: 12,
          }}
        >
          <div className="toolbar" style={{ marginBottom: 0, alignItems: 'flex-end' }}>
            <div className="field-group">
              <label htmlFor="insights-bank-filter" className="field-label">
                Bank / Card
              </label>
              <select
                id="insights-bank-filter"
                className="select"
                value={bankFilter}
                onChange={(e) => setBankFilter(e.target.value)}
              >
                <option value="">All Banks &amp; Cards</option>
                {(data?.available_banks ?? []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label htmlFor="insights-currency-filter" className="field-label">
                Currency
              </label>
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
            </div>

            <DateRangeControl
              idPrefix="insights"
              dateFrom={dateFrom}
              dateTo={dateTo}
              onChangeFrom={(val) => {
                setActivePreset('all');
                setDateFrom(val);
              }}
              onChangeTo={(val) => {
                setActivePreset('all');
                setDateTo(val);
              }}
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
                  setActivePreset('all');
                }}
              >
                Reset
              </button>
            )}
          </div>

          <div className="date-presets" role="group" aria-label="Quick date ranges">
            {(
              [
                ['all', 'All Time'],
                ['this_month', 'Latest Month'],
                ['last_3m', 'Last 3 Months'],
                ['ytd', 'Year to Date'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-pill${activePreset === key ? ' active' : ''}`}
                aria-pressed={activePreset === key}
                onClick={() => applyPreset(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="error-banner" role="alert">
          {errorMsg}
        </div>
      )}

      {loading && !data && (
        <div className="stack-gap" aria-busy="true" aria-label="Loading insights">
          <div className="kpi-grid">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="surface kpi-card">
                <div className="skeleton-line" style={{ width: '55%', marginBottom: 8 }} />
                <div className="skeleton-line" style={{ width: '75%', height: 24 }} />
              </div>
            ))}
          </div>
          <div className="surface surface-pad">
            <div className="skeleton-block" style={{ height: 220 }} />
          </div>
        </div>
      )}

      {data && kpis && cmp && kpis.transaction_count === 0 && !bankFilter && !dateFrom && !dateTo && (
        <div className="surface surface-pad empty-state">
          <h2 style={{ margin: '0 0 6px', fontSize: 18, color: 'var(--ink-primary)' }}>
            No approved transactions yet
          </h2>
          <p style={{ margin: '0 0 16px', maxWidth: 480, marginInline: 'auto' }}>
            Upload a bank statement PDF and approve it in Staging Review to unlock monthly
            comparisons, category trends, and recurring charge detection.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigateTab('upload')}
            >
              Upload Statements
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onNavigateTab('staging')}
            >
              Open Staging Review
            </button>
          </div>
        </div>
      )}

      {data && kpis && cmp && fair && (kpis.transaction_count > 0 || bankFilter || dateFrom || dateTo) && (
        <div className={`stack-gap${loading ? ' busy-fade' : ''}`}>
          {/* 4 Headline Comparison KPI Cards */}
          <div className="kpi-grid">
            {/* Card 1: Latest Complete Month vs Prior Month */}
            <KpiStatCard
              label={`${fair.latestMonth ? `${formatMonthShort(fair.latestMonth)} Spend` : 'Latest Month'} (${kpis.currency})`}
              value={formatMoney(fair.latestMonthSpend)}
              disabled={!fair.latestMonth}
              onClick={() => {
                if (!fair.latestMonth) return;
                const rng = monthRange(fair.latestMonth);
                drillWithFilters({ dateFrom: rng.from, dateTo: rng.to });
              }}
              footer={
                fair.momComparable && fair.previousMonth && fair.momDeltaAmount !== null ? (
                  <span
                    className={`kpi-delta ${
                      isZeroAmount(fair.momDeltaAmount)
                        ? 'flat'
                        : isNegativeAmount(fair.momDeltaAmount)
                          ? 'down'
                          : 'up'
                    }`}
                  >
                    {isNegativeAmount(fair.momDeltaAmount) ? '▼' : '▲'}{' '}
                    {fair.momDeltaPct !== null
                      ? `${isNegativeAmount(fair.momDeltaPct) ? '' : '+'}${fair.momDeltaPct}%`
                      : `${formatMoney(fair.momDeltaAmount, { sign: 'always' })} ${kpis.currency}`}{' '}
                    vs. {formatMonthShort(fair.previousMonth)}
                  </span>
                ) : (
                  <span className="kpi-sub">
                    {fair.momReason ?? 'Add another month to compare'}
                  </span>
                )
              }
            />

            {/* Card 2: Complete-Months Rolling Average */}
            <KpiStatCard
              label={`${
                fair.rollingAvgMonths >= 3
                  ? '3-Month Average'
                  : `${fair.rollingAvgMonths || 1}-Month Average`
              } (${kpis.currency})`}
              value={fair.rollingAvgSpend ? formatMoney(fair.rollingAvgSpend) : '—'}
              footer={
                fair.vsAvgComparable && fair.vsAvgAmount !== null ? (
                  <span
                    className={`kpi-delta ${
                      isZeroAmount(fair.vsAvgAmount)
                        ? 'flat'
                        : isNegativeAmount(fair.vsAvgAmount)
                          ? 'down'
                          : 'up'
                    }`}
                  >
                    {fair.vsAvgPct !== null
                      ? isNegativeAmount(fair.vsAvgAmount)
                        ? `▼ ${fair.vsAvgPct.replace('-', '')}% below average`
                        : `▲ +${fair.vsAvgPct}% above average`
                      : isNegativeAmount(fair.vsAvgAmount)
                        ? `▼ ${formatMoney(fair.vsAvgAmount, { sign: 'always' })} ${kpis.currency} below average`
                        : `▲ ${formatMoney(fair.vsAvgAmount, { sign: 'always' })} ${kpis.currency} above average`}
                  </span>
                ) : (
                  <span className="kpi-sub">
                    {fair.vsAvgReason ?? 'Needs at least 2 complete months'}
                  </span>
                )
              }
            />

            {/* Card 3: Top Category Mover */}
            {fair.topMover ? (
              <KpiStatCard
                label="Biggest Category Shift"
                value={
                  <span style={{ fontSize: 16, lineHeight: 1.25 }}>
                    <span
                      className="cat-dot"
                      style={categoryColorStyle(fair.topMover.category_color, {
                        marginRight: 8,
                        verticalAlign: 'middle',
                      })}
                    />
                    {fair.topMover.category_name}
                  </span>
                }
                onClick={() =>
                  drillWithFilters({ categoryId: fair.topMover?.category_id ?? undefined })
                }
                footer={
                  <span
                    className={`kpi-delta ${
                      isNegativeAmount(fair.topMover.delta_amount) ? 'down' : 'up'
                    }`}
                  >
                    {isNegativeAmount(fair.topMover.delta_amount) ? '▼' : '▲'}{' '}
                    {formatMoney(fair.topMover.delta_amount, { sign: 'always' })}{' '}
                    {kpis.currency} vs. {formatMonthShort(fair.topMover.previous_month)}
                  </span>
                }
              />
            ) : (
              <KpiStatCard
                label="Biggest Category Shift"
                value="—"
                footer={
                  <span className="kpi-sub">
                    {fair.momReason ?? 'Compares latest vs. prior month'}
                  </span>
                }
              />
            )}

            {/* Card 4: Total Period Net Spend */}
            <KpiStatCard
              label={`Total Net Spend (${kpis.currency})`}
              value={formatMoney(kpis.net_spend)}
              footer={
                <span className="kpi-sub">
                  Gross {formatMoney(kpis.gross_spend)} − Refunds{' '}
                  {formatMoney(kpis.total_refunds)} · {kpis.spend_transaction_count} item
                  {kpis.spend_transaction_count === 1 ? '' : 's'}
                </span>
              }
            />
          </div>

          {/* Compact Data Health & Card Mechanics Strip */}
          <div className="data-health-strip" aria-label="Bookkeeping and data health summary">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px', alignItems: 'center' }}>
              <span
                className="health-metric"
                title="Credit card bill payments are kept out of spending totals so purchases are never double-counted."
              >
                Card Payments Excluded:{' '}
                <strong>
                  {formatMoney(kpis.total_card_payments)} {kpis.currency}
                </strong>
              </span>
              <span className="health-metric">
                Fees &amp; Interest:{' '}
                <strong
                  style={{
                    color: !isZeroAmount(kpis.total_fees_interest)
                      ? 'var(--status-err-fg)'
                      : 'var(--ink-primary)',
                  }}
                >
                  {formatMoney(kpis.total_fees_interest)} {kpis.currency}
                </strong>
              </span>
              <span className="health-metric">
                Cashback Redeemed:{' '}
                <strong
                  style={{
                    color: !isZeroAmount(kpis.total_cashback)
                      ? 'var(--status-pass-fg)'
                      : 'var(--ink-primary)',
                  }}
                >
                  {formatMoney(kpis.total_cashback)} {kpis.currency}
                </strong>
              </span>
            </div>

            <button
              type="button"
              id="kpi-uncategorized-btn"
              className={`health-metric-btn${kpis.uncategorized_count > 0 ? ' warn' : ''}`}
              onClick={() => drillWithFilters({ uncategorizedOnly: true })}
            >
              <span>
                {kpis.uncategorized_count === 0
                  ? 'All categorized'
                  : `${kpis.uncategorized_count} uncategorized — review →`}
              </span>
            </button>
          </div>

          {/* Monthly Spend Trend Bar Chart */}
          <section className="surface surface-pad">
            <div className="section-title">Monthly Spending Trend ({kpis.currency})</div>
            <MonthlyTrendChart
              points={data.monthly_trend}
              currency={kpis.currency}
              trendComparability={fair.trendComparability}
              onSelectMonth={(month) => {
                const rng = monthRange(month);
                drillWithFilters({ dateFrom: rng.from, dateTo: rng.to });
              }}
            />
          </section>

          {/* Category Breakdown + Card / Bank Comparison */}
          <div className="insights-two-col">
            <section className="surface surface-pad">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  marginBottom: 12,
                }}
              >
                <div className="section-title" style={{ margin: 0 }}>
                  Spend by Category
                </div>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Click any category to view rows
                </span>
              </div>

              {data.category_breakdown.length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  No spend transactions in this range.
                </div>
              ) : (
                <div className="cat-bars">
                  {data.category_breakdown.map((cat) => {
                    const pctNum = Number(cat.share_pct);
                    const widthPct =
                      Number.isFinite(pctNum) && pctNum > 0
                        ? Math.min(100, Math.max(2, pctNum))
                        : 0;
                    return (
                      <button
                        key={cat.slug}
                        type="button"
                        className="cat-bar-row"
                        onClick={() =>
                          drillWithFilters({
                            categoryId: cat.category_id,
                            uncategorizedOnly: cat.slug === 'uncategorized',
                          })
                        }
                      >
                        <div className="cat-bar-top">
                          <span className="cat-label">
                            <span
                              className="cat-dot"
                              style={categoryColorStyle(cat.color_hex)}
                            />
                            {cat.name}
                            <span className="cat-tx-count">({cat.tx_count})</span>
                          </span>
                          <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                            <strong>{formatMoney(cat.net_spend)}</strong>{' '}
                            <span style={{ color: 'var(--ink-muted)' }}>
                              {cat.share_pct}%
                            </span>
                          </span>
                        </div>
                        <div className="cat-track">
                          <div
                            className="cat-fill"
                            style={categoryColorStyle(cat.color_hex, {
                              width: `${widthPct}%`,
                            })}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="surface surface-pad">
              <div className="section-title">Cards &amp; Banks (Cashback vs. Fees)</div>
              {data.bank_comparison.length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  No bank data available yet.
                </div>
              ) : (
                <ScrollableTable>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Bank / Card</th>
                        <th scope="col" className="num">
                          Spend
                        </th>
                        <th scope="col" className="num">
                          Fees
                        </th>
                        <th scope="col" className="num">
                          Cashback
                        </th>
                        <th scope="col" className="num">
                          Net Benefit
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.bank_comparison.map((b) => {
                        const feesNonZero = !isZeroAmount(b.fees_interest);
                        const cbNonZero = !isZeroAmount(b.cashback);
                        const benefitNeg = isNegativeAmount(b.net_benefit);
                        const benefitPos = !benefitNeg && !isZeroAmount(b.net_benefit);
                        return (
                          <tr
                            key={b.bank_name}
                            className="clickable-row"
                            onClick={() => drillWithFilters({ bankName: b.bank_name })}
                            title={`Filter ledger to ${b.bank_name}`}
                          >
                            <td>
                              <div style={{ fontWeight: 600 }}>{b.bank_name}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                {b.tx_count} spend · Paid {formatMoney(b.card_payments)}
                              </div>
                            </td>
                            <td className="num mono cell-nowrap">
                              {formatMoney(b.net_spend)}
                            </td>
                            <td
                              className={`num mono cell-nowrap${feesNonZero ? ' amount-debit' : ''}`}
                            >
                              {feesNonZero
                                ? formatMoney(b.fees_interest, { sign: 'debit' })
                                : '0.00'}
                            </td>
                            <td
                              className={`num mono cell-nowrap${cbNonZero ? ' amount-credit' : ''}`}
                            >
                              {cbNonZero
                                ? formatMoney(b.cashback, { sign: 'credit' })
                                : '0.00'}
                            </td>
                            <td
                              className={`num mono cell-nowrap ${
                                benefitNeg
                                  ? 'amount-debit'
                                  : benefitPos
                                    ? 'amount-credit'
                                    : ''
                              }`}
                            >
                              {formatMoney(b.net_benefit, { sign: 'always' })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </ScrollableTable>
              )}
            </section>
          </div>

          {/* Top Merchants + Recurring & Outliers */}
          <div className="insights-two-col">
            <section className="surface surface-pad">
              <div className="section-title">Top Merchants</div>
              {data.top_merchants.length === 0 ? (
                <div className="empty-state" style={{ padding: 24 }}>
                  No merchants recorded yet.
                </div>
              ) : (
                <ScrollableTable>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Merchant</th>
                        <th scope="col">Category</th>
                        <th scope="col" className="num">
                          Txns
                        </th>
                        <th scope="col" className="num">
                          Avg
                        </th>
                        <th scope="col" className="num">
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.top_merchants.map((m) => (
                        <tr
                          key={m.merchant}
                          className="clickable-row"
                          onClick={() => drillWithFilters({ search: m.merchant })}
                          title={`Search "${m.merchant}" in Approved Ledger`}
                        >
                          <td style={{ fontWeight: 600 }}>{m.merchant}</td>
                          <td>
                            <span className="cat-pill-inline">
                              <span
                                className="cat-dot"
                                style={categoryColorStyle(m.category_color)}
                              />
                              {m.category_name}
                            </span>
                          </td>
                          <td className="num mono">{m.tx_count}</td>
                          <td className="num mono cell-nowrap">
                            {formatMoney(m.avg_amount)}
                          </td>
                          <td className="num mono cell-nowrap" style={{ fontWeight: 600 }}>
                            {formatMoney(m.net_spend)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollableTable>
              )}
            </section>

            <section className="surface surface-pad stack-gap" style={{ gap: 18 }}>
              <div>
                <div className="section-title">Recurring Subscriptions &amp; Bills</div>
                {data.recurring_charges.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
                    None detected yet — requires consistent charges across 2 or more months.
                  </p>
                ) : (
                  <ScrollableTable>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Merchant</th>
                          <th scope="col" className="num">
                            Months
                          </th>
                          <th scope="col" className="num">
                            Typical
                          </th>
                          <th scope="col" className="num">
                            Total
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recurring_charges.map((rec) => (
                          <tr
                            key={rec.merchant}
                            className="clickable-row"
                            onClick={() => drillWithFilters({ search: rec.merchant })}
                          >
                            <td>
                              <div style={{ fontWeight: 600 }}>{rec.merchant}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                {rec.category_name}
                              </div>
                            </td>
                            <td className="num mono">{rec.months_seen}</td>
                            <td className="num mono cell-nowrap">
                              {formatMoney(rec.typical_amount)}
                            </td>
                            <td className="num mono cell-nowrap">
                              {formatMoney(rec.total_spent)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollableTable>
                )}
              </div>

              <div>
                <div className="section-title">Unusual Spending Spikes (2.5&times;+ Category Avg)</div>
                {data.outliers.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
                    No unusual high-value spikes detected in this period.
                  </p>
                ) : (
                  <ScrollableTable>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Date</th>
                          <th scope="col">Merchant</th>
                          <th scope="col" className="num">
                            Amount
                          </th>
                          <th scope="col" className="num">
                            vs. Avg
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.outliers.map((o) => (
                          <tr
                            key={o.transaction_id}
                            className="clickable-row"
                            onClick={() => drillWithFilters({ search: o.merchant })}
                          >
                            <td className="mono cell-nowrap">{o.transaction_date}</td>
                            <td>
                              <div style={{ fontWeight: 600 }}>{o.merchant}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                {o.category_name} · {o.bank_name}
                              </div>
                            </td>
                            <td className="num mono cell-nowrap amount-debit">
                              {formatMoney(o.amount, { sign: 'debit' })}
                            </td>
                            <td className="num mono cell-nowrap">
                              <span className="badge badge-flag">{o.multiple_of_avg}&times;</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollableTable>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
