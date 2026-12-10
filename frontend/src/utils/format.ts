import type { EntryKind, MatchField, MatchType, RuleDirection } from '../api/types';

export const ENTRY_KIND_OPTIONS: EntryKind[] = [
  'EXPENSE',
  'REFUND',
  'FEE_INTEREST',
  'CARD_PAYMENT',
  'EPP_ADJUSTMENT',
  'CASHBACK',
  'INCOME',
  'TRANSFER',
];

export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
  EXPENSE: 'Expense',
  REFUND: 'Refund',
  FEE_INTEREST: 'Fee / Interest',
  CARD_PAYMENT: 'Card Payment',
  EPP_ADJUSTMENT: 'Installment (EPP)',
  CASHBACK: 'Cashback',
  INCOME: 'Income',
  TRANSFER: 'Transfer',
};

export const MATCH_FIELD_LABELS: Record<MatchField, string> = {
  description: 'Description',
  bank_name: 'Bank',
  reference: 'Reference',
};

export const MATCH_TYPE_LABELS: Record<MatchType, string> = {
  contains: 'Contains',
  starts_with: 'Starts with',
  exact: 'Exact',
  regex: 'Regex',
};

export const DIRECTION_LABELS: Record<RuleDirection, string> = {
  any: 'Any',
  debit: 'Debit',
  credit: 'Credit',
};

export const VALIDATION_CODE_LABELS: Record<string, string> = {
  STATEMENT_RECONCILIATION_MISMATCH: 'Statement total mismatch',
  RUNNING_BALANCE_MISMATCH: 'Running balance mismatch',
  DATE_OUTSIDE_PERIOD: 'Date outside statement period',
  BOTH_DEBIT_AND_CREDIT: 'Both debit and credit populated',
  PAGE_BREAK_DUPLICATE_SUSPECTED: 'Possible page-break duplicate',
};

export function formatEntryKind(kind: EntryKind | string): string {
  return ENTRY_KIND_LABELS[kind as EntryKind] ?? kind;
}

export function formatValidationCode(code: string): string {
  return VALIDATION_CODE_LABELS[code] ?? code.replace(/_/g, ' ').toLowerCase();
}

/**
 * Insert thousands separators into an exact decimal string without ever parsing as float.
 * Examples: "1000.00" -> "1,000.00", "-12345.67" -> "−12,345.67".
 */
export function formatMoney(
  raw: string | null | undefined,
  opts?: { sign?: 'auto' | 'always' | 'debit' | 'credit'; useTypographicMinus?: boolean },
): string {
  if (raw === null || raw === undefined || raw === '') return '—';
  const trimmed = raw.trim();
  const isNeg = trimmed.startsWith('-');
  const unsigned = trimmed.replace(/^[+-]/, '');
  const [intPart, fracPart] = unsigned.split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formatted = fracPart !== undefined ? `${withCommas}.${fracPart}` : withCommas;

  const isZero = /^0+(?:\.0+)?$/.test(unsigned);
  const minusChar = opts?.useTypographicMinus === false ? '-' : '−';

  if (opts?.sign === 'debit') {
    return isZero ? formatted : `${minusChar}${formatted}`;
  }
  if (opts?.sign === 'credit') {
    return isZero ? formatted : `+${formatted}`;
  }
  if (opts?.sign === 'always') {
    if (isZero) return formatted;
    return isNeg ? `${minusChar}${formatted}` : `+${formatted}`;
  }
  return isNeg && !isZero ? `${minusChar}${formatted}` : formatted;
}

export function isZeroAmount(raw: string | null | undefined): boolean {
  if (!raw) return true;
  return /^[+-]?0+(?:\.0+)?$/.test(raw.trim());
}

export function isNegativeAmount(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  return trimmed.startsWith('-') && !isZeroAmount(trimmed);
}

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function formatMonthShort(yyyyMm: string | null | undefined): string {
  if (!yyyyMm || yyyyMm.length < 7) return yyyyMm ?? '—';
  const yr = yyyyMm.slice(0, 4);
  const moIdx = parseInt(yyyyMm.slice(5, 7), 10) - 1;
  if (moIdx < 0 || moIdx > 11) return yyyyMm;
  return `${MONTH_NAMES[moIdx]} ${yr}`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
