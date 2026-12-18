export interface DateRangeProps {
  idPrefix: string;
  label?: string;
  dateFrom: string;
  dateTo: string;
  onChangeFrom: (value: string) => void;
  onChangeTo: (value: string) => void;
  compact?: boolean;
  error?: string | null;
}

export function DateRange({
  idPrefix,
  label = 'Date range',
  dateFrom,
  dateTo,
  onChangeFrom,
  onChangeTo,
  compact = false,
  error,
}: DateRangeProps) {
  const fromId = `${idPrefix}-date-from`;
  const toId = `${idPrefix}-date-to`;
  const errorId = error ? `${idPrefix}-date-error` : undefined;
  const inputClasses = [
    'input',
    'ui-date-input',
    compact ? 'input-sm' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="field-group date-range-group">
      <span className="field-label">{label}</span>
      <div
        className="date-range-control ui-date-range"
        role="group"
        aria-label={label}
        aria-describedby={errorId}
      >
        <label htmlFor={fromId} className="sr-only">
          From date
        </label>
        <input
          id={fromId}
          type="date"
          className={inputClasses}
          aria-label="From date"
          aria-invalid={error ? true : undefined}
          value={dateFrom}
          onChange={(e) => onChangeFrom(e.target.value)}
        />
        <span className="date-range-sep" aria-hidden="true">
          &ndash;
        </span>
        <label htmlFor={toId} className="sr-only">
          To date
        </label>
        <input
          id={toId}
          type="date"
          className={inputClasses}
          aria-label="To date"
          aria-invalid={error ? true : undefined}
          value={dateTo}
          onChange={(e) => onChangeTo(e.target.value)}
        />
      </div>
      {error && (
        <span id={errorId} className="ui-field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
