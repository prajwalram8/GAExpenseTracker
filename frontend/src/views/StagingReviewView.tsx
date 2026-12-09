import { Fragment, useEffect, useState } from 'react';
import {
  approveStatement,
  deleteStatement,
  getStatementDetail,
  patchStagingTransaction,
} from '../api/client';
import type {
  StagingTransaction,
  StatementDetail,
  StatementSummary,
} from '../api/types';

type SidebarFilter = 'PENDING' | 'FLAGGED' | 'APPROVED' | 'ALL';

interface EditDraft {
  transaction_date: string;
  post_date: string;
  description: string;
  reference: string;
  debit: string;
  credit: string;
}

interface StagingReviewViewProps {
  statements: StatementSummary[];
  selectedStatementId: number | null;
  onSelectStatement: (id: number | null) => void;
  onDataChanged: () => void;
}

export function StagingReviewView({
  statements,
  selectedStatementId,
  onSelectStatement,
  onDataChanged,
}: StagingReviewViewProps) {
  const [filter, setFilter] = useState<SidebarFilter>('ALL');
  const [detail, setDetail] = useState<StatementDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);
  const [highlightedRowIdx, setHighlightedRowIdx] = useState<number | null>(null);
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [savingRowId, setSavingRowId] = useState<number | null>(null);

  const [overrideFlagged, setOverrideFlagged] = useState(false);
  const [approvalNote, setApprovalNote] = useState('');
  const [approving, setApproving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const filteredStatements = statements.filter((s) => {
    if (filter === 'PENDING') return s.approval_status === 'PENDING';
    if (filter === 'FLAGGED')
      return s.reconciliation_status === 'FLAGGED' && s.approval_status !== 'APPROVED';
    if (filter === 'APPROVED') return s.approval_status === 'APPROVED';
    return true;
  });

  useEffect(() => {
    if (selectedStatementId === null && filteredStatements.length > 0) {
      onSelectStatement(filteredStatements[0].id);
    }
  }, [selectedStatementId, filteredStatements, onSelectStatement]);

  useEffect(() => {
    if (selectedStatementId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingRowId(null);
    setDraft(null);
    setExpandedRowId(null);
    setHighlightedRowIdx(null);
    setOverrideFlagged(false);
    setApprovalNote('');
    setConfirmDelete(false);

    getStatementDetail(selectedStatementId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load statement.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedStatementId]);

  function startEdit(txn: StagingTransaction) {
    setEditingRowId(txn.id);
    setDraft({
      transaction_date: txn.transaction_date,
      post_date: txn.post_date ?? '',
      description: txn.description,
      reference: txn.reference ?? '',
      debit: txn.debit,
      credit: txn.credit,
    });
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  async function saveEdit(txnId: number) {
    if (!draft || !detail) return;
    setSavingRowId(txnId);
    setErrorMsg(null);
    try {
      const updated = await patchStagingTransaction(txnId, {
        transaction_date: draft.transaction_date,
        post_date: draft.post_date.trim() ? draft.post_date.trim() : null,
        description: draft.description,
        reference: draft.reference.trim() ? draft.reference.trim() : null,
        debit: draft.debit.trim(),
        credit: draft.credit.trim(),
      });
      // Re-fetch full statement detail so every row's updated validation status is in sync.
      const refreshed = await getStatementDetail(updated.statement.id);
      setDetail(refreshed);
      setEditingRowId(null);
      setDraft(null);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save transaction edit.');
    } finally {
      setSavingRowId(null);
    }
  }

  async function toggleReject(txn: StagingTransaction) {
    if (!detail) return;
    setSavingRowId(txn.id);
    setErrorMsg(null);
    const nextStatus = txn.review_status === 'REJECTED' ? 'PENDING' : 'REJECTED';
    try {
      const updated = await patchStagingTransaction(txn.id, {
        review_status: nextStatus,
      });
      const refreshed = await getStatementDetail(updated.statement.id);
      setDetail(refreshed);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update row status.');
    } finally {
      setSavingRowId(null);
    }
  }

  async function handleApprove() {
    if (!detail) return;
    setApproving(true);
    setErrorMsg(null);
    try {
      const res = await approveStatement(detail.statement.id, {
        override_flagged: overrideFlagged,
        approval_note: approvalNote.trim() || undefined,
      });
      const refreshed = await getStatementDetail(detail.statement.id);
      setDetail(refreshed);
      setSuccessMsg(
        `Committed ${res.committed_count} transactions to the approved ledger` +
          (res.rejected_count > 0 ? ` (${res.rejected_count} rejected excluded).` : '.'),
      );
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setApproving(false);
    }
  }

  async function handleDelete() {
    if (!detail) return;
    setErrorMsg(null);
    try {
      await deleteStatement(detail.statement.id);
      setDetail(null);
      onSelectStatement(null);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  const stmt = detail?.statement ?? null;
  const isApproved = stmt?.approval_status === 'APPROVED';
  const isFlagged = stmt?.reconciliation_status === 'FLAGGED';
  const activeCount = detail
    ? detail.transactions.filter((t) => t.review_status !== 'REJECTED').length
    : 0;
  const canApprove =
    Boolean(stmt) &&
    !isApproved &&
    !approving &&
    (!isFlagged || (overrideFlagged && approvalNote.trim().length > 0));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Staging Review &amp; Reconciliation Gate</h1>
          <p className="page-lead">
            Verify statement math, inspect raw PDF provenance, edit or reject flagged
            rows, and explicitly approve into the ledger.
          </p>
        </div>
      </div>

      <div className="staging-layout">
        <aside className="sidebar" aria-label="Staged statements list">
          <div className="filter-pills">
            {(
              [
                ['ALL', 'All'],
                ['PENDING', 'Pending'],
                ['FLAGGED', 'Flagged'],
                ['APPROVED', 'Approved'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                id={`filter-stmt-${key.toLowerCase()}`}
                className={`filter-pill${filter === key ? ' active' : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="stmt-list">
            {filteredStatements.length === 0 ? (
              <div className="surface surface-pad empty-state" style={{ padding: 24 }}>
                No statements match this filter.
              </div>
            ) : (
              filteredStatements.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  id={`stmt-card-${item.id}`}
                  className={`stmt-card${selectedStatementId === item.id ? ' selected' : ''}`}
                  onClick={() => onSelectStatement(item.id)}
                >
                  <div className="stmt-card-top">
                    <span className="stmt-bank">
                      {item.bank_name || 'Unknown Bank'}
                    </span>
                    {item.approval_status === 'APPROVED' ? (
                      <span className="badge badge-pass">Approved</span>
                    ) : item.reconciliation_status === 'FLAGGED' ? (
                      <span className="badge badge-flag">Flagged</span>
                    ) : (
                      <span className="badge badge-neutral">Pending</span>
                    )}
                  </div>
                  <div className="stmt-meta">
                    <span className="mono">
                      {item.period_start} → {item.period_end}
                    </span>
                  </div>
                  <div className="stmt-meta">
                    <span>
                      {item.transaction_count} rows · {item.currency}
                    </span>
                    <span className="mono">Δ {item.discrepancy}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className="surface surface-pad" aria-label="Statement review workspace">
          {loadingDetail && (
            <div className="empty-state">Loading statement details…</div>
          )}

          {!loadingDetail && !detail && (
            <div className="empty-state">
              Select a statement from the left rail to inspect its reconciliation and
              staged transactions.
            </div>
          )}

          {!loadingDetail && detail && stmt && (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 12,
                  flexWrap: 'wrap',
                  marginBottom: 16,
                }}
              >
                <div>
                  <h2 style={{ margin: 0, fontSize: 18 }}>
                    {stmt.bank_name || 'Unknown Bank'}{' '}
                    {stmt.account_number_masked && (
                      <span
                        className="mono"
                        style={{ fontSize: 14, color: 'var(--ink-secondary)' }}
                      >
                        ({stmt.account_number_masked})
                      </span>
                    )}
                  </h2>
                  <p className="page-lead">
                    <span className="mono">
                      {stmt.period_start} to {stmt.period_end}
                    </span>{' '}
                    · {stmt.statement_type === 'credit_card' ? 'Credit Card' : 'Checking'}{' '}
                    · Parser: <span className="mono">{stmt.parser_name}</span> ·{' '}
                    {stmt.page_count} page{stmt.page_count === 1 ? '' : 's'}
                    {stmt.was_encrypted ? ' · Decrypted in-memory' : ''}
                  </p>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span
                    className={`badge ${
                      stmt.reconciliation_status === 'PASSED'
                        ? 'badge-pass'
                        : 'badge-flag'
                    }`}
                  >
                    Reconciliation: {stmt.reconciliation_status}
                  </span>
                  <span
                    className={`badge ${
                      stmt.approval_status === 'APPROVED'
                        ? 'badge-pass'
                        : 'badge-neutral'
                    }`}
                  >
                    Ledger: {stmt.approval_status}
                  </span>
                </div>
              </div>

              {errorMsg && <div className="error-banner">{errorMsg}</div>}
              {successMsg && (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 6,
                    background: 'var(--status-pass-bg)',
                    border: '1px solid var(--status-pass-border)',
                    color: 'var(--status-pass-fg)',
                    fontSize: 13,
                    marginBottom: 12,
                  }}
                >
                  {successMsg}
                </div>
              )}

              {/* Reconciliation Math Strip */}
              <div className="recon-grid">
                <div className="recon-cell">
                  <div className="recon-label">Opening ({stmt.currency})</div>
                  <div className="recon-value">{stmt.opening_balance}</div>
                </div>
                <div className="recon-cell">
                  <div className="recon-label">Total Debits</div>
                  <div className="recon-value amt-debit">{stmt.total_debits}</div>
                </div>
                <div className="recon-cell">
                  <div className="recon-label">Total Credits</div>
                  <div className="recon-value amt-credit">{stmt.total_credits}</div>
                </div>
                <div className="recon-cell">
                  <div className="recon-label">Computed Closing</div>
                  <div className="recon-value">{stmt.computed_closing_balance}</div>
                </div>
                <div className="recon-cell">
                  <div className="recon-label">Printed Closing</div>
                  <div className="recon-value">{stmt.closing_balance}</div>
                </div>
                <div
                  className={`recon-cell ${
                    stmt.reconciliation_status === 'PASSED' ? 'pass' : 'flag'
                  }`}
                >
                  <div className="recon-label">Discrepancy</div>
                  <div className="recon-value">{stmt.discrepancy}</div>
                </div>
              </div>

              {/* Validation Issues */}
              {detail.validation_errors.length > 0 && (
                <div className="issues-box" role="alert">
                  <p className="issues-box-title">
                    Validation Issues ({detail.validation_errors.length})
                  </p>
                  {detail.validation_errors.map((issue, idx) => (
                    <div key={`${issue.code}-${idx}`} className="issue-item">
                      <div>
                        <strong className="mono">{issue.code}</strong>: {issue.message}
                      </div>
                      {issue.source_row_index !== null && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setHighlightedRowIdx(issue.source_row_index);
                            const el = document.getElementById(
                              `staging-row-idx-${issue.source_row_index}`,
                            );
                            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }}
                        >
                          Jump to P{issue.page_number} · Row {issue.source_row_index}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Staged Transactions Table */}
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Pg</th>
                      <th>Txn Date</th>
                      <th>Post Date</th>
                      <th>Description</th>
                      <th>Ref</th>
                      <th className="num">Debit</th>
                      <th className="num">Credit</th>
                      <th className="num">Balance</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.transactions.map((txn) => {
                      const isEditing = editingRowId === txn.id && draft !== null;
                      const isExpanded = expandedRowId === txn.id;
                      const isRejected = txn.review_status === 'REJECTED';
                      const rowClass = [
                        isRejected
                          ? 'row-rejected'
                          : txn.reconciliation_status === 'FLAGGED'
                            ? 'row-flagged'
                            : '',
                        highlightedRowIdx === txn.source_row_index
                          ? 'row-highlight'
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' ');

                      return (
                        <Fragment key={txn.id}>
                          <tr
                            id={`staging-row-idx-${txn.source_row_index}`}
                            className={rowClass}
                          >
                            <td className="mono">{txn.source_row_index}</td>
                            <td className="mono">{txn.page_number}</td>

                            {isEditing && draft ? (
                              <>
                                <td>
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 105 }}
                                    value={draft.transaction_date}
                                    onChange={(e) =>
                                      setDraft({
                                        ...draft,
                                        transaction_date: e.target.value,
                                      })
                                    }
                                  />
                                </td>
                                <td>
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 105 }}
                                    value={draft.post_date}
                                    placeholder="YYYY-MM-DD"
                                    onChange={(e) =>
                                      setDraft({ ...draft, post_date: e.target.value })
                                    }
                                  />
                                </td>
                                <td>
                                  <input
                                    className="input input-sm"
                                    style={{ width: '100%', minWidth: 180 }}
                                    value={draft.description}
                                    onChange={(e) =>
                                      setDraft({
                                        ...draft,
                                        description: e.target.value,
                                      })
                                    }
                                  />
                                </td>
                                <td>
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 95 }}
                                    value={draft.reference}
                                    onChange={(e) =>
                                      setDraft({ ...draft, reference: e.target.value })
                                    }
                                  />
                                </td>
                                <td className="num">
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 85, textAlign: 'right' }}
                                    value={draft.debit}
                                    onChange={(e) =>
                                      setDraft({ ...draft, debit: e.target.value })
                                    }
                                  />
                                </td>
                                <td className="num">
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 85, textAlign: 'right' }}
                                    value={draft.credit}
                                    onChange={(e) =>
                                      setDraft({ ...draft, credit: e.target.value })
                                    }
                                  />
                                </td>
                                <td className="num">{txn.running_balance ?? '—'}</td>
                                <td>
                                  <span className="badge badge-neutral">Editing</span>
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  <button
                                    type="button"
                                    id={`save-row-${txn.id}`}
                                    className="btn btn-primary btn-sm"
                                    disabled={savingRowId === txn.id}
                                    onClick={() => void saveEdit(txn.id)}
                                  >
                                    Save
                                  </button>{' '}
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => {
                                      setEditingRowId(null);
                                      setDraft(null);
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="mono">{txn.transaction_date}</td>
                                <td className="mono">{txn.post_date ?? '—'}</td>
                                <td className="desc-col">{txn.description}</td>
                                <td className="mono">{txn.reference ?? '—'}</td>
                                <td
                                  className={`num${txn.debit_minor > 0 ? ' amt-debit' : ''}`}
                                >
                                  {txn.debit_minor > 0 ? txn.debit : '—'}
                                </td>
                                <td
                                  className={`num${txn.credit_minor > 0 ? ' amt-credit' : ''}`}
                                >
                                  {txn.credit_minor > 0 ? txn.credit : '—'}
                                </td>
                                <td className="num">{txn.running_balance ?? '—'}</td>
                                <td>
                                  {isRejected ? (
                                    <span className="badge badge-neutral">Rejected</span>
                                  ) : txn.reconciliation_status === 'FLAGGED' ? (
                                    <span className="badge badge-flag">Flagged</span>
                                  ) : (
                                    <span className="badge badge-pass">Passed</span>
                                  )}
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  <button
                                    type="button"
                                    id={`prov-row-${txn.id}`}
                                    className="btn btn-ghost btn-sm"
                                    onClick={() =>
                                      setExpandedRowId(isExpanded ? null : txn.id)
                                    }
                                  >
                                    {isExpanded ? 'Hide Raw' : 'Raw'}
                                  </button>
                                  {!isApproved && (
                                    <>
                                      <button
                                        type="button"
                                        id={`edit-row-${txn.id}`}
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => startEdit(txn)}
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        id={`toggle-reject-${txn.id}`}
                                        className="btn btn-ghost btn-sm"
                                        disabled={savingRowId === txn.id}
                                        onClick={() => void toggleReject(txn)}
                                      >
                                        {isRejected ? 'Restore' : 'Reject'}
                                      </button>
                                    </>
                                  )}
                                </td>
                              </>
                            )}
                          </tr>

                          {isExpanded && (
                            <tr className="provenance-row">
                              <td colSpan={11}>
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: 16,
                                    fontSize: 12,
                                    color: 'var(--ink-secondary)',
                                  }}
                                >
                                  <span>
                                    <strong>Statement ID:</strong>{' '}
                                    <span className="mono">{txn.statement_id}</span>
                                  </span>
                                  <span>
                                    <strong>Page:</strong>{' '}
                                    <span className="mono">{txn.page_number}</span>
                                  </span>
                                  <span>
                                    <strong>Source Row:</strong>{' '}
                                    <span className="mono">{txn.source_row_index}</span>
                                  </span>
                                  <span>
                                    <strong>Signed Minor Units:</strong>{' '}
                                    <span className="mono">{txn.signed_amount_minor}</span>
                                  </span>
                                </div>
                                <pre className="raw-line-pre">{txn.raw_text_line}</pre>
                                {txn.validation_errors.length > 0 && (
                                  <div
                                    style={{
                                      marginTop: 8,
                                      fontSize: 12,
                                      color: 'var(--status-flag-fg)',
                                    }}
                                  >
                                    {txn.validation_errors.map((err, i) => (
                                      <div key={i}>
                                        <strong className="mono">{err.code}</strong>:{' '}
                                        {err.message}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Explicit Staging Gate Approval Bar */}
              <div className="approval-bar">
                {isApproved ? (
                  <div className="approval-bar-row">
                    <div>
                      <strong>Approved &amp; Committed to Ledger</strong>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        Approved at{' '}
                        <span className="mono">{stmt.approved_at ?? '—'}</span>
                        {stmt.approval_note ? ` · Note: ${stmt.approval_note}` : ''}
                      </div>
                    </div>
                    <span className="badge badge-pass">Immutable</span>
                  </div>
                ) : (
                  <>
                    {isFlagged && (
                      <div className="override-controls">
                        <label className="checkbox-label">
                          <input
                            id="chk-override-flagged"
                            type="checkbox"
                            checked={overrideFlagged}
                            onChange={(e) => setOverrideFlagged(e.target.checked)}
                          />
                          I acknowledge this statement is FLAGGED (discrepancy:{' '}
                          <span className="mono">
                            {stmt.discrepancy} {stmt.currency}
                          </span>
                          ) and want to commit {activeCount} active rows anyway.
                        </label>
                        <input
                          id="input-approval-note"
                          type="text"
                          className="input"
                          placeholder="Required audit note (e.g., 0.01 AED bank summary rounding mismatch)"
                          value={approvalNote}
                          onChange={(e) => setApprovalNote(e.target.value)}
                        />
                      </div>
                    )}

                    <div className="approval-bar-row">
                      <div>
                        {!confirmDelete ? (
                          <button
                            type="button"
                            id="btn-delete-staged"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmDelete(true)}
                          >
                            Delete Staged Statement
                          </button>
                        ) : (
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <span style={{ fontSize: 12, color: 'var(--status-err-fg)' }}>
                              Delete this unapproved statement?
                            </span>
                            <button
                              type="button"
                              id="btn-confirm-delete"
                              className="btn btn-danger btn-sm"
                              onClick={() => void handleDelete()}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setConfirmDelete(false)}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        id="btn-approve-statement"
                        className="btn btn-primary"
                        disabled={!canApprove}
                        onClick={() => void handleApprove()}
                      >
                        {approving
                          ? 'Committing…'
                          : isFlagged
                            ? `Approve Flagged Statement (${activeCount} Rows)`
                            : `Approve & Commit ${activeCount} Rows to Ledger`}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
