import type {
  InsightsComparisons,
  MonthlyTrendPoint,
  StatementSummary,
  TopMover,
} from '../api/types';

export interface MonthCoverageStatus {
  month: string;
  totalDays: number;
  coveringAccounts: string[];
  overlappingAccounts: string[];
  incompleteAccounts: string[];
  isComplete: boolean;
}

export interface ComparabilityResult {
  comparable: boolean;
  reason: string | null;
}

export interface FairComparisonSummary {
  latestMonth: string | null;
  latestMonthIsComplete: boolean;
  latestMonthSpend: string;
  previousMonth: string | null;
  previousMonthSpend: string | null;
  momComparable: boolean;
  momReason: string | null;
  momDeltaAmount: string | null;
  momDeltaPct: string | null;
  momPctHiddenLarge: boolean;
  rollingAvgSpend: string | null;
  rollingAvgMonths: number;
  vsAvgAmount: string | null;
  vsAvgPct: string | null;
  vsAvgPctHiddenLarge: boolean;
  vsAvgComparable: boolean;
  vsAvgReason: string | null;
  topMover: TopMover | null;
  monthStatuses: Map<string, MonthCoverageStatus>;
  trendComparability: Map<string, ComparabilityResult & { pctHiddenLarge: boolean }>;
}

const MONTH_LONG_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatMonthLong(yyyyMm: string): string {
  const moIdx = parseInt(yyyyMm.slice(5, 7), 10) - 1;
  return MONTH_LONG_NAMES[moIdx] ?? yyyyMm;
}

function formatMonthBrief(yyyyMm: string): string {
  const yr = yyyyMm.slice(0, 4);
  const moIdx = parseInt(yyyyMm.slice(5, 7), 10) - 1;
  const label = MONTH_SHORT_NAMES[moIdx];
  return label ? `${label} ${yr}` : yyyyMm;
}

export function accountKeyForStatement(stmt: StatementSummary): string {
  const bank = (stmt.bank_name ?? 'Unknown Bank').trim();
  const masked = (stmt.account_number_masked ?? '').trim();
  const curr = (stmt.currency ?? 'AED').trim().toUpperCase();
  return `${bank}::${masked}::${curr}`;
}

export function daysInMonth(yyyyMm: string): number {
  const year = parseInt(yyyyMm.slice(0, 4), 10);
  const month = parseInt(yyyyMm.slice(5, 7), 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return 30;
  }
  if (month === 2) {
    const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return isLeap ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

export function previousMonthKey(yyyyMm: string): string {
  let year = parseInt(yyyyMm.slice(0, 4), 10);
  let month = parseInt(yyyyMm.slice(5, 7), 10) - 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function isoToDayIndex(iso: string): number {
  const y = parseInt(iso.slice(0, 4), 10);
  const m = parseInt(iso.slice(5, 7), 10);
  const d = parseInt(iso.slice(8, 10), 10);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function countCoveredDays(
  periods: ReadonlyArray<{ period_start: string; period_end: string }>,
  yyyyMm: string,
  rangeFilter?: { dateFrom?: string; dateTo?: string },
): { coveredDays: number; overlaps: boolean; totalDays: number } {
  const totalDays = daysInMonth(yyyyMm);
  const monthStart = isoToDayIndex(`${yyyyMm}-01`);
  const monthEnd = isoToDayIndex(`${yyyyMm}-${String(totalDays).padStart(2, '0')}`);
  const filterStart = rangeFilter?.dateFrom ? isoToDayIndex(rangeFilter.dateFrom) : null;
  const filterEnd = rangeFilter?.dateTo ? isoToDayIndex(rangeFilter.dateTo) : null;

  const intervals: Array<[number, number]> = [];
  for (const p of periods) {
    if (!p.period_start || !p.period_end) continue;
    let s = isoToDayIndex(p.period_start);
    let e = isoToDayIndex(p.period_end);
    if (filterStart !== null) s = Math.max(s, filterStart);
    if (filterEnd !== null) e = Math.min(e, filterEnd);
    if (e < s) continue;
    if (e < monthStart || s > monthEnd) continue;
    intervals.push([Math.max(s, monthStart), Math.min(e, monthEnd)]);
  }

  if (intervals.length === 0) {
    return { coveredDays: 0, overlaps: false, totalDays };
  }

  intervals.sort((a, b) => a[0] - b[0]);
  let mergedCount = 0;
  let [curStart, curEnd] = intervals[0];
  for (let i = 1; i < intervals.length; i += 1) {
    const [nextStart, nextEnd] = intervals[i];
    if (nextStart <= curEnd + 1) {
      curEnd = Math.max(curEnd, nextEnd);
    } else {
      mergedCount += curEnd - curStart + 1;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  mergedCount += curEnd - curStart + 1;

  return { coveredDays: mergedCount, overlaps: true, totalDays };
}

export function filterApprovedStatements(
  statements: ReadonlyArray<StatementSummary>,
  filters?: { bankFilter?: string; currency?: string },
): StatementSummary[] {
  const targetBank = filters?.bankFilter?.trim() || '';
  const targetCurr = filters?.currency?.trim().toUpperCase() || '';
  return statements.filter((s) => {
    if (s.approval_status !== 'APPROVED') return false;
    if (targetBank && (s.bank_name ?? '') !== targetBank) return false;
    if (targetCurr && s.currency.toUpperCase() !== targetCurr) return false;
    return true;
  });
}

export function assessMonthCoverage(
  approvedStatements: ReadonlyArray<StatementSummary>,
  yyyyMm: string,
  rangeFilter?: { dateFrom?: string; dateTo?: string },
): MonthCoverageStatus {
  const byAccount = new Map<string, StatementSummary[]>();
  for (const s of approvedStatements) {
    const key = accountKeyForStatement(s);
    const existing = byAccount.get(key);
    if (existing) {
      existing.push(s);
    } else {
      byAccount.set(key, [s]);
    }
  }

  const coveringAccounts: string[] = [];
  const overlappingAccounts: string[] = [];
  const incompleteAccounts: string[] = [];
  const totalDays = daysInMonth(yyyyMm);

  for (const [acctKey, stmts] of byAccount.entries()) {
    const { coveredDays, overlaps } = countCoveredDays(stmts, yyyyMm, rangeFilter);
    if (!overlaps) continue;
    overlappingAccounts.push(acctKey);
    const uncoveredDays = totalDays - coveredDays;
    if (uncoveredDays <= 3) {
      coveringAccounts.push(acctKey);
    } else {
      incompleteAccounts.push(acctKey);
    }
  }

  coveringAccounts.sort();
  overlappingAccounts.sort();
  incompleteAccounts.sort();

  const isComplete =
    coveringAccounts.length >= 1 &&
    overlappingAccounts.length === coveringAccounts.length;

  return {
    month: yyyyMm,
    totalDays,
    coveringAccounts,
    overlappingAccounts,
    incompleteAccounts,
    isComplete,
  };
}

function sameSortedSet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function compareMonthCoverage(
  monthA: string,
  statusA: MonthCoverageStatus,
  monthB: string,
  statusB: MonthCoverageStatus,
): ComparabilityResult {
  if (!statusB.isComplete && !statusA.isComplete) {
    return {
      comparable: false,
      reason: `Add full ${formatMonthLong(monthB)} and ${formatMonthLong(monthA)} statements to compare.`,
    };
  }
  if (!statusB.isComplete) {
    return {
      comparable: false,
      reason: `Add ${formatMonthLong(monthB)}'s statement to compare.`,
    };
  }
  if (!statusA.isComplete) {
    return {
      comparable: false,
      reason: `Add full statements for ${formatMonthLong(monthA)} to compare.`,
    };
  }
  if (!sameSortedSet(statusA.coveringAccounts, statusB.coveringAccounts)) {
    return {
      comparable: false,
      reason: `Different cards active in ${formatMonthBrief(monthA)} vs. ${formatMonthBrief(monthB)}.`,
    };
  }
  return { comparable: true, reason: null };
}

export function minorUnitsToDecimalString(minorVal: bigint, minorUnits = 2): string {
  const isNeg = minorVal < 0n;
  const abs = isNeg ? -minorVal : minorVal;
  const scale = 10n ** BigInt(minorUnits);
  const whole = abs / scale;
  const frac = abs % scale;
  const fracStr =
    minorUnits > 0 ? `.${frac.toString().padStart(minorUnits, '0')}` : '';
  return `${isNeg ? '-' : ''}${whole.toString()}${fracStr}`;
}

function divideRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) return 0n;
  const isNeg = numerator < 0n;
  const abs = isNeg ? -numerator : numerator;
  const q = (abs + denominator / 2n) / denominator;
  return isNeg ? -q : q;
}

function computeDeltaSummary(
  currentMinor: bigint,
  previousMinor: bigint,
  minorUnits = 2,
): {
  deltaAmount: string;
  deltaPct: string | null;
  pctHiddenLarge: boolean;
} {
  const deltaMinor = currentMinor - previousMinor;
  const deltaAmount = minorUnitsToDecimalString(deltaMinor, minorUnits);

  if (previousMinor <= 0n) {
    return {
      deltaAmount,
      deltaPct: null,
      pctHiddenLarge: currentMinor > previousMinor,
    };
  }

  const isNeg = deltaMinor < 0n;
  const absDelta = isNeg ? -deltaMinor : deltaMinor;
  // Tenths of a percent rounded half-up: (|delta| * 1000) / prev
  const pctTenths = (absDelta * 1000n + previousMinor / 2n) / previousMinor;

  // Suppress >= 1,000% changes (1000.0% === 10000 tenths) and show amount only.
  if (pctTenths >= 10_000n) {
    return {
      deltaAmount,
      deltaPct: null,
      pctHiddenLarge: true,
    };
  }

  const whole = pctTenths / 10n;
  const tenth = pctTenths % 10n;
  const pctStr = `${isNeg && pctTenths > 0n ? '-' : ''}${whole.toString()}.${tenth.toString()}`;
  return {
    deltaAmount,
    deltaPct: pctStr,
    pctHiddenLarge: false,
  };
}

export function computeFairDashboardComparisons(
  statements: ReadonlyArray<StatementSummary>,
  monthlyTrend: ReadonlyArray<MonthlyTrendPoint>,
  rawComparisons: InsightsComparisons,
  filters?: {
    bankFilter?: string;
    currency?: string;
    dateFrom?: string;
    dateTo?: string;
  },
): FairComparisonSummary {
  const filteredApproved = filterApprovedStatements(statements, filters);
  const rangeFilter =
    filters?.dateFrom || filters?.dateTo
      ? { dateFrom: filters.dateFrom || undefined, dateTo: filters.dateTo || undefined }
      : undefined;
  const minorUnits = filteredApproved[0]?.currency_minor_units ?? 2;

  const trendByMonth = new Map<string, MonthlyTrendPoint>();
  const allMonthKeys = new Set<string>();
  for (const pt of monthlyTrend) {
    trendByMonth.set(pt.month, pt);
    allMonthKeys.add(pt.month);
    allMonthKeys.add(previousMonthKey(pt.month));
  }

  const monthStatuses = new Map<string, MonthCoverageStatus>();
  for (const month of allMonthKeys) {
    monthStatuses.set(month, assessMonthCoverage(filteredApproved, month, rangeFilter));
  }

  const sortedTrend = [...monthlyTrend].sort((a, b) => a.month.localeCompare(b.month));
  const completeTrend = sortedTrend.filter(
    (pt) => monthStatuses.get(pt.month)?.isComplete === true,
  );

  // Per-bar comparability map so trend tooltips never cite invalid MoM %.
  const trendComparability = new Map<
    string,
    ComparabilityResult & { pctHiddenLarge: boolean }
  >();
  for (let i = 0; i < sortedTrend.length; i += 1) {
    const pt = sortedTrend[i];
    const prevKey = previousMonthKey(pt.month);
    const curStatus =
      monthStatuses.get(pt.month) ??
      assessMonthCoverage(filteredApproved, pt.month, rangeFilter);
    const prevStatus =
      monthStatuses.get(prevKey) ??
      assessMonthCoverage(filteredApproved, prevKey, rangeFilter);
    const cmp = compareMonthCoverage(pt.month, curStatus, prevKey, prevStatus);
    const prevPt = trendByMonth.get(prevKey);
    const delta = computeDeltaSummary(
      BigInt(pt.net_spend_minor),
      BigInt(prevPt?.net_spend_minor ?? 0),
      minorUnits,
    );
    trendComparability.set(pt.month, {
      comparable: cmp.comparable,
      reason: cmp.reason,
      pctHiddenLarge: delta.pctHiddenLarge,
    });
  }

  if (sortedTrend.length === 0) {
    return {
      latestMonth: null,
      latestMonthIsComplete: false,
      latestMonthSpend: '0.00',
      previousMonth: null,
      previousMonthSpend: null,
      momComparable: false,
      momReason: 'Add a statement to compare.',
      momDeltaAmount: null,
      momDeltaPct: null,
      momPctHiddenLarge: false,
      rollingAvgSpend: null,
      rollingAvgMonths: 0,
      vsAvgAmount: null,
      vsAvgPct: null,
      vsAvgPctHiddenLarge: false,
      vsAvgComparable: false,
      vsAvgReason: 'Needs at least 2 complete months',
      topMover: null,
      monthStatuses,
      trendComparability,
    };
  }

  const latestPoint =
    completeTrend.length > 0
      ? completeTrend[completeTrend.length - 1]
      : sortedTrend[sortedTrend.length - 1];
  const latestStatus =
    monthStatuses.get(latestPoint.month) ??
    assessMonthCoverage(filteredApproved, latestPoint.month, rangeFilter);
  const latestMinor = BigInt(latestPoint.net_spend_minor);

  const prevCalMonth = previousMonthKey(latestPoint.month);
  const prevCalStatus =
    monthStatuses.get(prevCalMonth) ??
    assessMonthCoverage(filteredApproved, prevCalMonth, rangeFilter);
  const prevCalPoint = trendByMonth.get(prevCalMonth) ?? null;

  const momCheck = compareMonthCoverage(
    latestPoint.month,
    latestStatus,
    prevCalMonth,
    prevCalStatus,
  );

  let momDeltaAmount: string | null = null;
  let momDeltaPct: string | null = null;
  let momPctHiddenLarge = false;
  if (momCheck.comparable) {
    const prevMinor = BigInt(prevCalPoint?.net_spend_minor ?? 0);
    const delta = computeDeltaSummary(latestMinor, prevMinor, minorUnits);
    momDeltaAmount = delta.deltaAmount;
    momDeltaPct = delta.deltaPct;
    momPctHiddenLarge = delta.pctHiddenLarge;
  }

  // Rolling 3-month average across complete months sharing latestPoint's covering account set.
  const recentComplete = completeTrend
    .filter((pt) => pt.month <= latestPoint.month)
    .slice(-3);
  const latestAccounts = latestStatus.coveringAccounts;
  const matchingWindow = recentComplete.filter((pt) => {
    const st = monthStatuses.get(pt.month);
    return st ? sameSortedSet(st.coveringAccounts, latestAccounts) : false;
  });
  const hasCardSetChange =
    recentComplete.length > matchingWindow.length && latestStatus.isComplete;

  let rollingAvgSpend: string | null = null;
  let rollingAvgMonths = matchingWindow.length;
  let vsAvgAmount: string | null = null;
  let vsAvgPct: string | null = null;
  let vsAvgPctHiddenLarge = false;
  let vsAvgComparable = false;
  let vsAvgReason: string | null = 'Needs at least 2 complete months';

  if (matchingWindow.length === 1) {
    rollingAvgSpend = matchingWindow[0].net_spend;
    rollingAvgMonths = 1;
    vsAvgComparable = false;
    vsAvgReason = hasCardSetChange
      ? 'Different cards active across recent months.'
      : 'Needs at least 2 complete months';
  } else if (matchingWindow.length >= 2) {
    const sumMinor = matchingWindow.reduce(
      (acc, pt) => acc + BigInt(pt.net_spend_minor),
      0n,
    );
    const avgMinor = divideRoundHalfUp(sumMinor, BigInt(matchingWindow.length));
    rollingAvgSpend = minorUnitsToDecimalString(avgMinor, minorUnits);
    rollingAvgMonths = matchingWindow.length;

    if (!hasCardSetChange && latestStatus.isComplete) {
      vsAvgComparable = true;
      vsAvgReason = null;
      const vsAvg = computeDeltaSummary(latestMinor, avgMinor, minorUnits);
      vsAvgAmount = vsAvg.deltaAmount;
      vsAvgPct = vsAvg.deltaPct;
      vsAvgPctHiddenLarge = vsAvg.pctHiddenLarge;
    } else {
      vsAvgComparable = false;
      vsAvgReason = 'Different cards active across recent months.';
    }
  }

  // Keep backend's topMover only when its two months match our comparable current/previous months.
  let validTopMover: TopMover | null = null;
  if (
    momCheck.comparable &&
    rawComparisons.top_mover &&
    rawComparisons.top_mover.current_month === latestPoint.month &&
    rawComparisons.top_mover.previous_month === prevCalMonth
  ) {
    const rawPct = rawComparisons.top_mover.delta_pct;
    const hideTopPct =
      rawPct !== null &&
      BigInt(rawPct.trim().replace(/^[+-]/, '').split('.')[0] || '0') >= 1000n;
    validTopMover = hideTopPct
      ? { ...rawComparisons.top_mover, delta_pct: null }
      : rawComparisons.top_mover;
  }

  return {
    latestMonth: latestPoint.month,
    latestMonthIsComplete: latestStatus.isComplete,
    latestMonthSpend: latestPoint.net_spend,
    previousMonth: prevCalMonth,
    previousMonthSpend: prevCalPoint?.net_spend ?? (momCheck.comparable ? '0.00' : null),
    momComparable: momCheck.comparable,
    momReason: momCheck.reason,
    momDeltaAmount,
    momDeltaPct,
    momPctHiddenLarge,
    rollingAvgSpend,
    rollingAvgMonths,
    vsAvgAmount,
    vsAvgPct,
    vsAvgPctHiddenLarge,
    vsAvgComparable,
    vsAvgReason,
    topMover: validTopMover,
    monthStatuses,
    trendComparability,
  };
}
