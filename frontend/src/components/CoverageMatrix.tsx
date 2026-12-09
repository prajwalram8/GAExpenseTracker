import type { CoverageCell, CoverageMatrixResponse } from '../api/types';

interface CoverageMatrixProps {
  matrix: CoverageMatrixResponse | null;
  onSelectStatement: (statementId: number) => void;
}

export function CoverageMatrix({
  matrix,
  onSelectStatement,
}: CoverageMatrixProps) {
  if (!matrix || matrix.banks.length === 0) {
    return (
      <section className="surface surface-pad" aria-label="Statement coverage matrix">
        <h2 className="section-heading">Statement Coverage (Bank × Month)</h2>
        <div className="empty-state">
          No statements ingested yet. Upload one or more PDF statements above to populate
          your monthly coverage grid.
        </div>
      </section>
    );
  }

  const lookup = new Map<string, CoverageCell>();
  for (const cell of matrix.cells) {
    lookup.set(`${cell.bank_name}::${cell.month}`, cell);
  }

  return (
    <section className="surface surface-pad" aria-label="Statement coverage matrix">
      <div className="section-heading">
        <span>Statement Coverage (Bank × Month)</span>
        <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--ink-muted)' }}>
          Click any cell to open in Staging Review
        </span>
      </div>
      <div className="coverage-wrap">
        <table className="coverage-table">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Bank</th>
              {matrix.months.map((month) => (
                <th key={month} className="mono">
                  {month}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.banks.map((bank) => (
              <tr key={bank}>
                <td className="bank-col">{bank}</td>
                {matrix.months.map((month) => {
                  const cell = lookup.get(`${bank}::${month}`);
                  if (!cell) {
                    return (
                      <td key={month} style={{ color: 'var(--ink-muted)' }}>
                        —
                      </td>
                    );
                  }
                  const cls =
                    cell.approval_status === 'APPROVED'
                      ? 'cov-cell-approved'
                      : cell.reconciliation_status === 'FLAGGED'
                        ? 'cov-cell-flagged'
                        : 'cov-cell-pending';
                  const label =
                    cell.approval_status === 'APPROVED'
                      ? 'Approved'
                      : cell.reconciliation_status === 'FLAGGED'
                        ? 'Flagged'
                        : 'Staged';
                  return (
                    <td key={month}>
                      <button
                        type="button"
                        id={`cov-cell-${cell.latest_statement_id}`}
                        className={`cov-cell-btn ${cls}`}
                        onClick={() => onSelectStatement(cell.latest_statement_id)}
                        title={`${bank} · ${month} (${cell.reconciliation_status} / ${cell.approval_status})`}
                      >
                        {label}
                        {cell.statement_count > 1 ? ` (${cell.statement_count})` : ''}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
