import type { CoverageCell, CoverageMatrixResponse } from '../api/types';
import { formatMonthShort } from '../utils/format';

interface CoverageMatrixProps {
  coverage: CoverageMatrixResponse | null;
  onSelectStatement: (statementId: number) => void;
}

export function CoverageMatrix({
  coverage,
  onSelectStatement,
}: CoverageMatrixProps) {
  if (!coverage || coverage.banks.length === 0 || coverage.months.length === 0) {
    return (
      <div className="surface surface-pad">
        <div className="section-title">Statement Coverage (Bank &times; Month)</div>
        <div className="empty-state">
          No statements ingested yet. Drop one or more bank PDFs above to track monthly
          coverage across your cards.
        </div>
      </div>
    );
  }

  const cellMap = new Map<string, CoverageCell>();
  for (const cell of coverage.cells) {
    cellMap.set(`${cell.bank_name}::${cell.month}`, cell);
  }

  function cellMeta(cell: CoverageCell): { cls: string; label: string } {
    if (cell.approval_status === 'APPROVED') {
      return { cls: 'cov-cell-approved', label: 'Approved' };
    }
    if (cell.approval_status === 'REJECTED') {
      return { cls: 'cov-cell-rejected', label: 'Rejected' };
    }
    if (cell.reconciliation_status === 'FLAGGED') {
      return { cls: 'cov-cell-flagged', label: 'Needs Review' };
    }
    return { cls: 'cov-cell-pending', label: 'Ready to Approve' };
  }

  return (
    <div className="surface surface-pad">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 4,
        }}
      >
        <div className="section-title" style={{ margin: 0 }}>
          Statement Coverage (Bank &times; Billing Month)
        </div>
        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
          Grouped by statement closing month · Insights groups by transaction date
        </span>
      </div>

      <div className="coverage-wrap">
        <table className="coverage-table">
          <thead>
            <tr>
              <th scope="col" className="bank-col">
                Bank / Card
              </th>
              {coverage.months.map((month) => (
                <th scope="col" key={month} className="mono" title={`Statement closing month ${month}`}>
                  {formatMonthShort(month)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coverage.banks.map((bank) => {
              const presentCount = coverage.months.filter((m) =>
                cellMap.has(`${bank}::${m}`),
              ).length;
              return (
                <tr key={bank}>
                  <td className="bank-col">
                    <div>{bank}</div>
                    <div
                      className="mono"
                      style={{ fontSize: 11, fontWeight: 400, color: 'var(--ink-muted)' }}
                    >
                      {presentCount}/{coverage.months.length} months
                    </div>
                  </td>
                  {coverage.months.map((month) => {
                    const cell = cellMap.get(`${bank}::${month}`);
                    if (!cell) {
                      return (
                        <td key={month}>
                          <span
                            className="cov-cell-missing"
                            title={`No statement uploaded for ${bank} (${formatMonthShort(month)})`}
                          >
                            Missing
                          </span>
                        </td>
                      );
                    }
                    const meta = cellMeta(cell);
                    return (
                      <td key={month}>
                        <button
                          type="button"
                          className={`cov-cell-btn ${meta.cls}`}
                          onClick={() => onSelectStatement(cell.latest_statement_id)}
                          aria-label={`${bank} ${formatMonthShort(month)}: ${meta.label}. Open in Staging Review`}
                          title={`${bank} · ${formatMonthShort(month)} · ${meta.label}${
                            cell.statement_count > 1
                              ? ` (${cell.statement_count} statements)`
                              : ''
                          }`}
                        >
                          {meta.label}
                          {cell.statement_count > 1 ? ` (${cell.statement_count})` : ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="cov-legend">
        <span>Click any uploaded cell to inspect in Staging Review.</span>
        <span>·</span>
        <span>
          <strong>Missing</strong> = no statement uploaded for that billing month.
        </span>
      </div>
    </div>
  );
}
