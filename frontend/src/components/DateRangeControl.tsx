interface DateRangeControlProps {
  idPrefix: string;
  label?: string;
  dateFrom: string;
  dateTo: string;
  onChangeFrom: (value: string) => void;
  onChangeTo: (value: string) => void;
}

export function DateRangeControl({
  idPrefix,
  label = 'Date range',
  dateFrom,
  dateTo,
  onChangeFrom,
  onChangeTo,
}: DateRangeControlProps) {
  const fromId = `${idPrefix}-date-from`;
  const toId = `${idPrefix}-date-to`;

  return (
    <div className="field-group date-range-group">
      <span className="field-label">{label}</span>
      <div className="date-range-control" role="group" aria-label={label}>
        <label htmlFor={fromId} className="sr-only">
          From date
        </label>
        <input
          id={fromId}
          type="date"
          className="input mono"
          aria-label="From date"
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
          className="input mono"
          aria-label="To date"
          value={dateTo}
          onChange={(e) => onChangeTo(e.target.value)}
        />
      </div>
    </div>
  );
}
