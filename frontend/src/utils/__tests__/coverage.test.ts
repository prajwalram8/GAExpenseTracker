import { describe, it, expect } from 'vitest';
import type {
  InsightsComparisons,
  MonthlyTrendPoint,
  StatementSummary,
} from '../../api/types';
import {
  assessMonthCoverage,
  computeFairDashboardComparisons,
  daysInMonth,
} from '../coverage';

let nextId = 1;

function stmt(
  periodStart: string,
  periodEnd: string,
  overrides: Partial<StatementSummary> = {},
): StatementSummary {
  const id = nextId++;
  return {
    id,
    file_sha256: `synthetic-${id}`,
    source_filename: `synthetic_${id}.pdf`,
    bank_name: 'Northstar Bank',
    account_number_masked: '****4821',
    statement_type: 'credit_card',
    currency: 'AED',
    currency_minor_units: 2,
    period_start: periodStart,
    period_end: periodEnd,
    opening_balance: '0.00',
    closing_balance: '0.00',
    total_credits: '0.00',
    total_debits: '0.00',
    computed_closing_balance: '0.00',
    discrepancy: '0.00',
    opening_balance_minor: 0,
    closing_balance_minor: 0,
    total_credits_minor: 0,
    total_debits_minor: 0,
    parser_name: 'synthetic_cc_v1',
    page_count: 1,
    was_encrypted: false,
    reconciliation_status: 'PASSED',
    approval_status: 'APPROVED',
    approved_at: '2026-12-01T00:00:00Z',
    approval_note: null,
    transaction_count: 1,
    rejected_count: 0,
    issue_count: 0,
    ingested_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function trend(month: string, netSpendMinor: number): MonthlyTrendPoint {
  const whole = Math.trunc(netSpendMinor / 100);
  const frac = String(netSpendMinor % 100).padStart(2, '0');
  const netSpend = `${whole}.${frac}`;
  return {
    month,
    gross_spend: netSpend,
    refunds: '0.00',
    fees_interest: '0.00',
    net_spend: netSpend,
    net_spend_minor: netSpendMinor,
    card_payments: '0.00',
    cashback: '0.00',
    tx_count: 1,
    mom_change_amount: null,
    mom_change_pct: null,
  };
}

const RAW: InsightsComparisons = {
  latest_month: null,
  latest_month_spend: '0.00',
  previous_month: null,
  previous_month_spend: null,
  mom_delta_amount: null,
  mom_delta_pct: null,
  three_month_avg_spend: null,
  vs_three_month_avg_amount: null,
  vs_three_month_avg_pct: null,
  months_in_average: 0,
  top_mover: null,
};

describe('calendar-month statements', () => {
  it('treats two full calendar months as complete and comparable', () => {
    const statements = [stmt('2026-10-01', '2026-10-31'), stmt('2026-11-01', '2026-11-30')];
    const result = computeFairDashboardComparisons(statements, [
      trend('2026-10', 150000),
      trend('2026-11', 180000),
    ], RAW);

    expect(result.monthStatuses.get('2026-10')?.isComplete).toBe(true);
    expect(result.monthStatuses.get('2026-11')?.isComplete).toBe(true);
    expect(result.latestMonth).toBe('2026-11');
    expect(result.momComparable).toBe(true);
    expect(result.momReason).toBeNull();
    expect(result.momDeltaAmount).toBe('300.00');
    expect(result.momDeltaPct).toBe('20.0');
    expect(result.rollingAvgSpend).toBe('1650.00');
    expect(result.rollingAvgMonths).toBe(2);
  });
});

describe('mid-month statement periods', () => {
  it('needs both overlapping statements before a month counts as complete', () => {
    const first = stmt('2026-09-16', '2026-10-15');
    const second = stmt('2026-10-16', '2026-11-15');

    const alone = assessMonthCoverage([first], '2026-10');
    expect(alone.isComplete).toBe(false);
    expect(alone.incompleteAccounts).toEqual(['Northstar Bank::****4821::AED']);

    const paired = assessMonthCoverage([first, second], '2026-10');
    expect(paired.isComplete).toBe(true);
    expect(paired.coveringAccounts).toEqual(['Northstar Bank::****4821::AED']);
  });
});

describe('missing month with a stray cross-period row', () => {
  it('refuses to compare against the missing month and ignores it in the average', () => {
    const statements = [stmt('2026-09-01', '2026-09-30'), stmt('2026-11-01', '2026-11-30')];
    const result = computeFairDashboardComparisons(statements, [
      trend('2026-09', 185000),
      trend('2026-10', 1800),
      trend('2026-11', 241800),
    ], RAW);

    expect(result.monthStatuses.get('2026-10')?.isComplete).toBe(false);
    expect(result.latestMonth).toBe('2026-11');
    expect(result.momComparable).toBe(false);
    expect(result.momDeltaPct).toBeNull();
    expect(result.momDeltaAmount).toBeNull();
    expect(result.momReason).toBe("Add October's statement to compare.");
    expect(result.rollingAvgSpend).toBe('2134.00');
    expect(result.rollingAvgMonths).toBe(2);
  });
});

describe('newly added card', () => {
  it('does not compare months covered by different card sets', () => {
    const cardA = { account_number_masked: '****1111' };
    const cardB = { account_number_masked: '****2222' };
    const statements = [
      stmt('2026-10-01', '2026-10-31', cardA),
      stmt('2026-11-01', '2026-11-30', cardA),
      stmt('2026-11-01', '2026-11-30', cardB),
    ];
    const result = computeFairDashboardComparisons(statements, [
      trend('2026-10', 100000),
      trend('2026-11', 260000),
    ], RAW);

    expect(result.monthStatuses.get('2026-10')?.isComplete).toBe(true);
    expect(result.monthStatuses.get('2026-11')?.isComplete).toBe(true);
    expect(result.momComparable).toBe(false);
    expect(result.momDeltaPct).toBeNull();
    expect(result.momReason).toBe('Different cards active in Nov 2026 vs. Oct 2026.');
    expect(result.vsAvgComparable).toBe(false);
    expect(result.vsAvgReason).toBe('Different cards active across recent months.');
  });
});

describe('February and the 3-day tolerance', () => {
  it('knows non-leap and leap February lengths', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
  });

  it('accepts up to 3 uncovered days and rejects 4 (non-leap year)', () => {
    expect(assessMonthCoverage([stmt('2026-02-04', '2026-02-28')], '2026-02').isComplete).toBe(true);
    expect(assessMonthCoverage([stmt('2026-02-05', '2026-02-28')], '2026-02').isComplete).toBe(false);
  });

  it('accepts up to 3 uncovered days and rejects 4 (leap year)', () => {
    expect(assessMonthCoverage([stmt('2028-02-04', '2028-02-29')], '2028-02').isComplete).toBe(true);
    expect(assessMonthCoverage([stmt('2028-02-05', '2028-02-29')], '2028-02').isComplete).toBe(false);
  });
});

describe('very large changes and date filters', () => {
  it('hides a percentage of 1,000% or more but keeps the amount', () => {
    const statements = [stmt('2026-10-01', '2026-10-31'), stmt('2026-11-01', '2026-11-30')];
    const result = computeFairDashboardComparisons(statements, [
      trend('2026-10', 1000),
      trend('2026-11', 15000),
    ], RAW);

    expect(result.momComparable).toBe(true);
    expect(result.momDeltaAmount).toBe('140.00');
    expect(result.momDeltaPct).toBeNull();
    expect(result.momPctHiddenLarge).toBe(true);
  });

  it('clips statement coverage to the active date filter', () => {
    const november = stmt('2026-11-01', '2026-11-30');
    expect(assessMonthCoverage([november], '2026-11').isComplete).toBe(true);
    const clipped = assessMonthCoverage([november], '2026-11', { dateFrom: '2026-11-15' });
    expect(clipped.isComplete).toBe(false);
  });
});
