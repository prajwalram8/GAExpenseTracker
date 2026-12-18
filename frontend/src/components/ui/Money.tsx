import { minorUnitsToDecimalString } from '../../utils/coverage';
import { formatMoney, isZeroAmount } from '../../utils/format';

export type MoneyKind = 'neutral' | 'inflow' | 'outflow' | 'fee';
export type MoneySize = 'sm' | 'md' | 'lg' | 'hero';

export interface MoneyProps {
  amountMinor?: number | bigint | null;
  amount?: string | null;
  currency?: string;
  decimals?: number;
  kind?: MoneyKind;
  showSign?: 'auto' | 'always' | 'never';
  size?: MoneySize;
  className?: string;
}

export function Money({
  amountMinor,
  amount,
  currency,
  decimals = 2,
  kind = 'neutral',
  showSign = 'auto',
  size = 'md',
  className,
}: MoneyProps) {
  const rawString =
    amountMinor !== undefined && amountMinor !== null
      ? minorUnitsToDecimalString(BigInt(amountMinor), decimals)
      : amount;

  const isZero = isZeroAmount(rawString);
  let signOpt: 'auto' | 'always' | 'debit' | 'credit' | undefined;
  if (showSign === 'always') {
    signOpt = kind === 'inflow' && !isZero ? 'credit' : 'always';
  } else if (kind === 'inflow' && !isZero && showSign === 'auto') {
    signOpt = 'credit';
  } else if (showSign === 'never' && rawString) {
    signOpt = 'auto';
  }

  const normalizedInput =
    showSign === 'never' && rawString ? rawString.trim().replace(/^[+-]/, '') : rawString;

  const formatted = formatMoney(normalizedInput, signOpt ? { sign: signOpt } : undefined);

  const kindClass =
    kind === 'inflow' && !isZero
      ? 'ui-money-inflow'
      : kind === 'fee' && !isZero
        ? 'ui-money-fee'
        : '';

  const sizeClass =
    size === 'hero'
      ? 'ui-money-hero'
      : size === 'lg'
        ? 'ui-money-lg'
        : size === 'sm'
          ? 'ui-money-sm'
          : 'ui-money-md';

  const classes = ['ui-money', sizeClass, kindClass, className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      {currency ? `${formatted} ${currency}` : formatted}
    </span>
  );
}
