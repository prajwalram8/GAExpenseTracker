import { categoryColorStyle } from '../../utils/theme';
import { Money } from './Money';

export interface TransactionRowProps {
  merchant: string;
  description?: string | null;
  dateLabel: string;
  cardLabel?: string | null;
  categoryName: string;
  categoryColor?: string | null;
  isManualOverride?: boolean;
  amountMinor?: number | bigint;
  amount?: string;
  currency?: string;
  isInflow?: boolean;
  onSelect?: () => void;
  onCategoryClick?: () => void;
}

export function TransactionRow({
  merchant,
  description,
  dateLabel,
  cardLabel,
  categoryName,
  categoryColor,
  isManualOverride = false,
  amountMinor,
  amount,
  currency,
  isInflow = false,
  onSelect,
  onCategoryClick,
}: TransactionRowProps) {
  const showRawDesc =
    Boolean(description) && description!.trim().toLowerCase() !== merchant.trim().toLowerCase();

  return (
    <div className={onSelect ? 'ui-tx-row ui-tx-row-interactive' : 'ui-tx-row'}>
      <div className="ui-tx-main">
        {onSelect ? (
          <button type="button" className="ui-tx-title-btn" onClick={onSelect}>
            {merchant}
          </button>
        ) : (
          <div style={{ fontWeight: 600 }}>{merchant}</div>
        )}
        <div className="ui-tx-meta">
          <span>{dateLabel}</span>
          {cardLabel && <span>{cardLabel}</span>}
          {showRawDesc && <span>{description}</span>}
        </div>
      </div>

      <div className="ui-tx-aside">
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onCategoryClick ? (
            <button type="button" className="category-pill-btn" onClick={onCategoryClick}>
              <span className="cat-dot" style={categoryColorStyle(categoryColor)} />
              <span>{categoryName}</span>
            </button>
          ) : (
            <span className="cat-pill-inline">
              <span className="cat-dot" style={categoryColorStyle(categoryColor)} />
              <span>{categoryName}</span>
            </span>
          )}
          {isManualOverride && (
            <span className="badge badge-flag" title="Manually set">
              Set by you
            </span>
          )}
        </div>

        <Money
          amountMinor={amountMinor}
          amount={amount}
          currency={currency}
          kind={isInflow ? 'inflow' : 'neutral'}
        />
      </div>
    </div>
  );
}
