import { Fragment, useEffect, useRef, useState } from 'react';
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
import { ScrollableTable } from '../components/ScrollableTable';
import {
  formatMoney,
  formatTimestamp,
  formatValidationCode,
  getErrorMessage,
  isZeroAmount,
} from '../utils/format';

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
  onOpenLedger?: () => void;
}

export function StagingReviewView({
  statements,
  selectedStatementId,
  onSelectStatement,
  onDataChanged,
  onOpenLedger,
}: StagingReviewViewProps) {
  const [filter, setFilter] = useState<SidebarFilter>('ALL');
  const [detail, setDetail] = useState<StatementDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);
  const [expandedDescIds, setExpandedDescIds] = useState<Record<number, boolean>>({});
  const [highlightedRowKey, setHighlightedRowKey] = useState<string | null>(null);
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [savingRowId, setSavingRowId] = useState<number | null>(null);

  const [overrideFlagged, setOverrideFlagged] = useState(false);
  const [approvalNote, setApprovalNote] = useState('');
  const [approving, setApproving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Client-side cache eliminates jarring unmount flashes when switching statements.
  const detailCacheRef = useRef<Map<number, StatementDetail>>(new Map());
  const editBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const sourceBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const deleteBtnRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<
    | { kind: 'edit'; id: number }
    | { kind: 'source'; id: number }
    | { kind: 'delete' }
    | null
  >(null);

  const counts = {
    ALL: statements.length,
    PENDING: statements.filter((s) => s.approval_status === 'PENDING').length,
    FLAGGED: statements.filter(
      (s) => s.reconciliation_status === 'FLAGGED' && s.approval_status !== 'APPROVED',
    ).length,
    APPROVED: statements.filter((s) => s.approval_status === 'APPROVED').length,
  };

  const filteredStatements = statements.filter((s) => {
    if (filter === 'PENDING') return s.approval_status === 'PENDING';
    if (filter === 'FLAGGED')
      return s.reconciliation_status === 'FLAGGED' && s.approval_status !== 'APPROVED';
    if (filter === 'APPROVED') return s.approval_status === 'APPROVED';
    return true;
  });

  useEffect(() => {
    if (deleting) return;
    if (selectedStatementId === null && filteredStatements.length > 0) {
      onSelectStatement(filteredStatements[0].id);
    } else if (
      selectedStatementId !== null &&
      statements.length > 0 &&
      !statements.some((s) => s.id === selectedStatementId)
    ) {
      onSelectStatement(filteredStatements[0]?.id ?? null);
    }
  }, [selectedStatementId, filteredStatements, statements, deleting, onSelectStatement]);

  useEffect(() => {
    if (selectedStatementId === null) {
      setDetail(null);
      setLoadingDetail(false);
      return;
    }

    const controller = new AbortController();
    const cached = detailCacheRef.current.get(selectedStatementId) ?? null;
    if (cached) {
      setDetail(cached);
    }
    setLoadingDetail(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingRowId(null);
    setDraft(null);
    setExpandedRowId(null);
    setHighlightedRowKey(null);
    setOverrideFlagged(false);
    setApprovalNote('');
    setConfirmDelete(false);

    getStatementDetail(selectedStatementId, controller.signal)
      .then((res) => {
        detailCacheRef.current.set(selectedStatementId, res);
        setDetail(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMsg(getErrorMessage(err, 'Failed to load statement.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDetail(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedStatementId]);

  useEffect(() => {
    const pending = restoreFocusRef.current;
    if (!pending) return;
    if (pending.kind === 'edit' && editingRowId === null) {
      restoreFocusRef.current = null;
      editBtnRefs.current[pending.id]?.focus();
    } else if (pending.kind === 'source' && expandedRowId === null) {
      restoreFocusRef.current = null;
      sourceBtnRefs.current[pending.id]?.focus();
    } else if (pending.kind === 'delete' && !confirmDelete) {
      restoreFocusRef.current = null;
      deleteBtnRef.current?.focus();
    }
  }, [editingRowId, expandedRowId, confirmDelete]);

  useEffect(() => {
    if (editingRowId === null && expandedRowId === null && !confirmDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingRowId !== null) {
        e.preventDefault();
        restoreFocusRef.current = { kind: 'edit', id: editingRowId };
        setEditingRowId(null);
        setDraft(null);
      } else if (confirmDelete) {
        e.preventDefault();
        restoreFocusRef.current = { kind: 'delete' };
        setConfirmDelete(false);
      } else if (expandedRowId !== null) {
        e.preventDefault();
        restoreFocusRef.current = { kind: 'source', id: expandedRowId };
        setExpandedRowId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingRowId, expandedRowId, confirmDelete]);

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

  function cancelEdit() {
    if (editingRowId !== null) {
      restoreFocusRef.current = { kind: 'edit', id: editingRowId };
    }
    setEditingRowId(null);
    setDraft(null);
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
      const refreshed = await getStatementDetail(updated.statement.id);
      detailCacheRef.current.set(updated.statement.id, refreshed);
      setDetail(refreshed);
      setEditingRowId(null);
      setDraft(null);
      onDataChanged();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to save transaction edit.'));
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
      detailCacheRef.current.set(updated.statement.id, refreshed);
      setDetail(refreshed);
      onDataChanged();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to update row status.'));
    } finally {
      setSavingRowId(null);
    }
  }

  async function handleApprove() {
    if (!detail) return;
    setApproving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await approveStatement(detail.statement.id, {
        override_flagged: overrideFlagged,
        approval_note: approvalNote.trim() || undefined,
      });
      const refreshed = await getStatementDetail(detail.statement.id);
      detailCacheRef.current.set(detail.statement.id, refreshed);
      setDetail(refreshed);
      setSuccessMsg(
        `Committed ${res.committed_count} verified transaction${res.committed_count === 1 ? '' : 's'} to your Approved Ledger.`,
      );
      onDataChanged();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to approve statement.'));
    } finally {
      setApproving(false);
    }
  }

  async function handleDelete() {
    if (!detail || deleting) return;
    const deletedId = detail.statement.id;
    const nextCandidate =
      filteredStatements.find((s) => s.id !== deletedId)?.id ??
      statements.find((s) => s.id !== deletedId)?.id ??
      null;

    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteStatement(deletedId);
      detailCacheRef.current.delete(deletedId);
      setDetail(null);
      setConfirmDelete(false);
      onSelectStatement(nextCandidate);
      onDataChanged();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to delete statement.'));
    } finally {
      setDeleting(false);
    }
  }

  function jumpToRow(pageNumber: number | null, rowIndex: number | null) {
    if (rowIndex === null || !detail) return;
    const targetTxn = detail.transactions.find(
      (t) =>
        t.source_row_index === rowIndex &&
        (pageNumber === null || t.page_number === pageNumber),
    );
    const key = targetTxn
      ? `${targetTxn.page_number}-${targetTxn.source_row_index}`
      : `${pageNumber ?? 1}-${rowIndex}`;
    setHighlightedRowKey(key);
    if (targetTxn) {
      setExpandedRowId(targetTxn.id);
    }
    const el = document.getElementById(`staging-row-${key}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  const stmt = detail?.statement ?? null;
  const isApproved = stmt?.approval_status === 'APPROVED';
  const isFlagged = stmt?.reconciliation_status === 'FLAGGED';
  const activeRowCount =
    detail?.transactions.filter((t) => t.review_status !== 'REJECTED').length ?? 0;

  // Smart column visibility: hide Post Date, Ref, and Balance when empty for this statement.
  const hasPostDate = Boolean(detail?.transactions.some((t) => Boolean(t.post_date)));
  const hasRef = Boolean(detail?.transactions.some((t) => Boolean(t.reference)));
  const hasBalance = Boolean(
    detail?.transactions.some((t) => t.running_balance !== null && t.running_balance !== ''),
  );
  const visibleColCount =
    7 + (hasPostDate ? 1 : 0) + (hasRef ? 1 : 0) + (hasBalance ? 1 : 0);

  const canApprove =
    Boolean(stmt) &&
    !isApproved &&
    !approving &&
    (!isFlagged || (overrideFlagged && approvalNote.trim().length > 0));

  const nextPendingStatement = statements.find(
    (s) => s.approval_status === 'PENDING' && s.id !== stmt?.id,
  );

  function handleEditKeyDown(e: React.KeyboardEvent, txnId: number) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void saveEdit(txnId);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Staging Review &amp; Verification Gate</h1>
          <p className="page-lead">
            Confirm every statement reconciles against its printed balances, inspect raw
            PDF lines, and explicitly approve transactions into your ledger.
          </p>
        </div>
      </div>

      <div className="staging-layout">
        {/* Sticky Statement Rail */}
        <aside className="sidebar" aria-label="Uploaded statements">
          <div className="filter-pills" role="group" aria-label="Filter statements">
            {(
              [
                ['ALL', `All (${counts.ALL})`],
                ['PENDING', `Pending (${counts.PENDING})`],
                ['FLAGGED', `Needs Review (${counts.FLAGGED})`],
                ['APPROVED', `Approved (${counts.APPROVED})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-pill${filter === key ? ' active' : ''}`}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="stmt-list">
            {filteredStatements.length === 0 ? (
              <div className="surface surface-pad" style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                No statements match this filter.
              </div>
            ) : (
              filteredStatements.map((s) => {
                const selected = s.id === selectedStatementId;
                const badgeClass =
                  s.approval_status === 'APPROVED'
                    ? 'badge-pass'
                    : s.reconciliation_status === 'FLAGGED'
                      ? 'badge-flag'
                      : 'badge-neutral';
                const badgeLabel =
                  s.approval_status === 'APPROVED'
                    ? 'Approved'
                    : s.reconciliation_status === 'FLAGGED'
                      ? 'Needs Review'
                      : 'Ready';
                const hasGap = !isZeroAmount(s.discrepancy);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`stmt-card${selected ? ' selected' : ''}`}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onSelectStatement(s.id)}
                  >
                    <div className="stmt-card-top">
                      <span className="stmt-bank">{s.bank_name ?? 'Unknown Bank'}</span>
                      <span className={`badge ${badgeClass}`}>{badgeLabel}</span>
                    </div>
                    <div className="stmt-meta mono">
                      {s.period_start} &rarr; {s.period_end}
                    </div>
                    <div
                      className="stmt-meta"
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <span>
                        {s.transaction_count} rows · {s.currency}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontWeight: hasGap ? 700 : 500,
                          color: hasGap ? 'var(--status-flag-fg)' : 'var(--ink-muted)',
                        }}
                        title={
                          hasGap
                            ? `Reconciliation gap of ${s.discrepancy} ${s.currency}`
                            : 'Reconciles exactly to 0.00'
                        }
                      >
                        {hasGap
                          ? `Gap ${formatMoney(s.discrepancy, { sign: 'always' })}`
                          : 'Balanced'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Statement Detail Pane */}
        <section className="surface surface-pad" style={{ minWidth: 0 }}>
          {!stmt && loadingDetail && (
            <div className="stack-gap" aria-busy="true" aria-label="Loading statement details">
              <div className="skeleton-line" style={{ width: '48%', height: 22 }} />
              <div className="recon-strip">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className="skeleton-block" />
                ))}
              </div>
              <div className="skeleton-block" style={{ height: 220 }} />
            </div>
          )}

          {!loadingDetail && !stmt && (
            <div className="empty-state">
              Select a statement on the left to inspect its reconciliation totals and
              transactions.
            </div>
          )}

          {stmt && detail && (
            <div className={loadingDetail ? 'busy-fade' : undefined}>
              {/* Header */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                  gap: 12,
                  marginBottom: 14,
                }}
              >
                <div>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    {stmt.bank_name ?? 'Unknown Bank'}{' '}
                    {stmt.account_number_masked && (
                      <span className="mono" style={{ fontWeight: 500, color: 'var(--ink-secondary)', fontSize: 14 }}>
                        ({stmt.account_number_masked})
                      </span>
                    )}
                  </h2>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 3 }}>
                    <span className="mono">
                      {stmt.period_start} to {stmt.period_end}
                    </span>{' '}
                    · {stmt.statement_type === 'credit_card' ? 'Credit Card' : 'Checking'} ·{' '}
                    {stmt.page_count} page{stmt.page_count === 1 ? '' : 's'}
                    <span
                      style={{ color: 'var(--ink-muted)', marginLeft: 8 }}
                      title={`Parser adapter: ${stmt.parser_name}`}
                    >
                      ({stmt.parser_name})
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span
                    className={`badge ${
                      stmt.reconciliation_status === 'PASSED' ? 'badge-pass' : 'badge-flag'
                    }`}
                  >
                    {stmt.reconciliation_status === 'PASSED'
                      ? 'Balanced'
                      : 'Discrepancy Flagged'}
                  </span>
                  <span className={`badge ${isApproved ? 'badge-pass' : 'badge-neutral'}`}>
                    {isApproved ? 'In Approved Ledger' : 'Staged (Pending)'}
                  </span>
                </div>
              </div>

              {errorMsg && (
                <div className="error-banner" role="alert">
                  {errorMsg}
                </div>
              )}
              {successMsg && (
                <div
                  className="success-banner"
                  role="status"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <span>{successMsg}</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {nextPendingStatement && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onSelectStatement(nextPendingStatement.id)}
                      >
                        Next Pending Statement &rarr;
                      </button>
                    )}
                    {onOpenLedger && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={onOpenLedger}
                      >
                        View Approved Ledger &rarr;
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Reconciliation Math Strip */}
              <div
                className="recon-strip"
                title={
                  stmt.statement_type === 'credit_card'
                    ? 'Credit card balance check: Opening + Debits − Credits = Closing'
                    : 'Checking balance check: Opening + Credits − Debits = Closing'
                }
              >
                <div className="recon-card">
                  <span className="recon-label">Opening ({stmt.currency})</span>
                  <span className="recon-val mono">{formatMoney(stmt.opening_balance)}</span>
                </div>
                <div className="recon-card">
                  <span className="recon-label">Total Debits</span>
                  <span className="recon-val mono amount-debit">
                    {formatMoney(stmt.total_debits, { sign: 'debit' })}
                  </span>
                </div>
                <div className="recon-card">
                  <span className="recon-label">Total Credits</span>
                  <span className="recon-val mono amount-credit">
                    {formatMoney(stmt.total_credits, { sign: 'credit' })}
                  </span>
                </div>
                <div className="recon-card">
                  <span className="recon-label">Computed Closing</span>
                  <span className="recon-val mono">
                    {formatMoney(stmt.computed_closing_balance)}
                  </span>
                </div>
                <div className="recon-card">
                  <span className="recon-label">Printed Closing</span>
                  <span className="recon-val mono">{formatMoney(stmt.closing_balance)}</span>
                </div>
                <div
                  className={`recon-card ${
                    isZeroAmount(stmt.discrepancy) ? 'pass' : 'flag'
                  }`}
                >
                  <span className="recon-label">Difference ({stmt.currency})</span>
                  <span className="recon-val mono">
                    {formatMoney(stmt.discrepancy, { sign: 'always' })}
                  </span>
                </div>
              </div>

              {/* Validation Issues */}
              {detail.validation_errors.length > 0 && (
                <div className="issues-panel" role="alert">
                  <div className="issues-panel-title">
                    {detail.validation_errors.length} Verification Issue
                    {detail.validation_errors.length === 1 ? '' : 's'} Found
                  </div>
                  {detail.validation_errors.map((issue, idx) => (
                    <div key={`${issue.code}-${idx}`} className="issue-row">
                      <span>
                        <strong title={`Technical code: ${issue.code}`}>
                          {formatValidationCode(issue.code)}
                        </strong>
                        : {issue.message}
                      </span>
                      {issue.source_row_index !== null && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            jumpToRow(issue.page_number, issue.source_row_index)
                          }
                        >
                          Jump to P{issue.page_number ?? '?'} · Row {issue.source_row_index}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Transactions Table */}
              <ScrollableTable>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">Pg</th>
                      <th scope="col">Date</th>
                      {hasPostDate && <th scope="col">Posted</th>}
                      <th scope="col" className="desc-col">
                        Description
                      </th>
                      {hasRef && <th scope="col">Ref</th>}
                      <th scope="col" className="num">
                        Debit
                      </th>
                      <th scope="col" className="num">
                        Credit
                      </th>
                      {hasBalance && (
                        <th scope="col" className="num">
                          Balance
                        </th>
                      )}
                      <th scope="col">Check</th>
                      <th scope="col" className="sticky-actions-col">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.transactions.map((txn) => {
                      const isEditing = editingRowId === txn.id && draft !== null;
                      const isExpanded = expandedRowId === txn.id;
                      const isRejected = txn.review_status === 'REJECTED';
                      const rowFlagged = txn.reconciliation_status === 'FLAGGED';
                      const rowKey = `${txn.page_number}-${txn.source_row_index}`;
                      const isHighlighted = highlightedRowKey === rowKey;
                      const isLongDesc = txn.description.length > 90;
                      const isDescExpanded = Boolean(expandedDescIds[txn.id]);

                      const rowClasses = [
                        isRejected ? 'row-rejected' : '',
                        rowFlagged && !isRejected ? 'row-flagged' : '',
                        isHighlighted ? 'row-highlighted' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');

                      return (
                        <Fragment key={txn.id}>
                          <tr id={`staging-row-${rowKey}`} className={rowClasses}>
                            <td className="mono cell-nowrap">{txn.source_row_index}</td>
                            <td className="mono cell-nowrap">{txn.page_number}</td>

                            {isEditing ? (
                              <>
                                <td>
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 112 }}
                                    aria-label="Transaction date"
                                    value={draft.transaction_date}
                                    onKeyDown={(e) => handleEditKeyDown(e, txn.id)}
                                    onChange={(e) =>
                                      setDraft({ ...draft, transaction_date: e.target.value })
                                    }
                                  />
                                </td>
                                {hasPostDate && (
                                  <td>
                                    <input
                                      className="input input-sm mono"
                                      style={{ width: 108 }}
                                      aria-label="Post date"
                                      value={draft.post_date}
                                      onKeyDown={(e) => handleEditKeyDown(e, txn.id)}
                                      onChange={(e) =>
                                        setDraft({ ...draft, post_date: e.target.value })
                                      }
                                    />
                                  </td>
                                )}
                                <td>
                                  <input
                                    className="input input-sm"
                                    style={{ width: '100%', minWidth: 160 }}
                                    aria-label="Description"
                                    value={draft.description}
                                    onKeyDown={(e) => handleEditKeyDown(e, txn.id)}
                                    onChange={(e) =>
                                      setDraft({ ...draft, description: e.target.value })
                                    }
                                  />
                                </td>
                                {hasRef && (
                                  <td>
                                    <input
                                      className="input input-sm mono"
                                      style={{ width: 96 }}
                                      aria-label="Reference"
                                      value={draft.reference}
                                      onKeyDown={(e) => handleEditKeyDown(e, txn.id)}
                                      onChange={(e) =>
                                        setDraft({ ...draft, reference: e.target.value })
                                      }
                                    />
                                  </td>
                                )}
                                <td className="num">
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 88, textAlign: 'right' }}
                                    aria-label="Debit amount"
                                    value={draft.debit}
                                    onKeyDown={(e) => handleEditKeyDown(e, txn.id)}
                                    onChange={(e) =>
                                      setDraft({ ...draft, debit: e.target.value })
                                    }
                                  />
                                </td>
                                <td className="num">
                                  <input
                                    className="input input-sm mono"
                                    style={{ width: 88, textAlign: 'right' }}
                                    aria-label="Credit amount"
                                    value={draft.credit}
                                    onKeyDown={(e) => handleEditKeyDown(e, txn.id)}
                                    onChange={(e) =>
                                      setDraft({ ...draft, credit: e.target.value })
                                    }
                                  />
                                </td>
                                {hasBalance && (
                                  <td className="num mono cell-nowrap">
                                    {formatMoney(txn.running_balance)}
                                  </td>
                                )}
                                <td>
                                  <span className="badge badge-neutral">Editing</span>
                                </td>
                                <td className="sticky-actions-col">
                                  <div className="table-actions-row">
                                    <button
                                      ref={(el) => {
                                        sourceBtnRefs.current[txn.id] = el;
                                      }}
                                      type="button"
                                      className="btn btn-sm btn-ghost"
                                      aria-expanded={isExpanded}
                                      onClick={() =>
                                        setExpandedRowId(isExpanded ? null : txn.id)
                                      }
                                    >
                                      {isExpanded ? 'Hide source line' : 'View source line'}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary"
                                      disabled={savingRowId === txn.id}
                                      onClick={() => void saveEdit(txn.id)}
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      onClick={cancelEdit}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="mono cell-nowrap">{txn.transaction_date}</td>
                                {hasPostDate && (
                                  <td className="mono cell-nowrap">
                                    {txn.post_date ?? '—'}
                                  </td>
                                )}
                                <td className="desc-col">
                                  <div
                                    className={`desc-clamp${isDescExpanded ? ' expanded' : ''}`}
                                  >
                                    {txn.description}
                                  </div>
                                  {isLongDesc && (
                                    <button
                                      type="button"
                                      className="desc-expand-btn"
                                      onClick={() =>
                                        setExpandedDescIds((prev) => ({
                                          ...prev,
                                          [txn.id]: !prev[txn.id],
                                        }))
                                      }
                                    >
                                      {isDescExpanded ? 'Show less' : 'Show more'}
                                    </button>
                                  )}
                                </td>
                                {hasRef && (
                                  <td className="mono" style={{ wordBreak: 'break-word' }}>
                                    {txn.reference ?? '—'}
                                  </td>
                                )}
                                <td className="num mono cell-nowrap amount-debit">
                                  {txn.debit_minor > 0
                                    ? formatMoney(txn.debit, { sign: 'debit' })
                                    : '—'}
                                </td>
                                <td className="num mono cell-nowrap amount-credit">
                                  {txn.credit_minor > 0
                                    ? formatMoney(txn.credit, { sign: 'credit' })
                                    : '—'}
                                </td>
                                {hasBalance && (
                                  <td className="num mono cell-nowrap">
                                    {formatMoney(txn.running_balance)}
                                  </td>
                                )}
                                <td className="cell-nowrap">
                                  {isRejected ? (
                                    <span className="badge badge-neutral">Excluded</span>
                                  ) : rowFlagged ? (
                                    <span className="badge badge-flag">Flagged</span>
                                  ) : (
                                    <span className="badge badge-pass">OK</span>
                                  )}
                                </td>
                                <td className="sticky-actions-col">
                                  <div className="table-actions-row" style={{ maxWidth: 132 }}>
                                    {!isApproved && (
                                      <>
                                        <button
                                          ref={(el) => {
                                            editBtnRefs.current[txn.id] = el;
                                          }}
                                          type="button"
                                          className="btn btn-sm btn-ghost"
                                          onClick={() => startEdit(txn)}
                                        >
                                          Edit
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-ghost"
                                          disabled={savingRowId === txn.id}
                                          onClick={() => void toggleReject(txn)}
                                        >
                                          {isRejected ? 'Restore' : 'Exclude'}
                                        </button>
                                      </>
                                    )}
                                    <button
                                      ref={(el) => {
                                        sourceBtnRefs.current[txn.id] = el;
                                      }}
                                      type="button"
                                      className="btn btn-sm btn-ghost"
                                      aria-expanded={isExpanded}
                                      onClick={() =>
                                        setExpandedRowId(isExpanded ? null : txn.id)
                                      }
                                    >
                                      {isExpanded ? 'Hide source line' : 'View source line'}
                                    </button>
                                  </div>
                                </td>
                              </>
                            )}
                          </tr>

                          {isExpanded && (
                            <tr className="provenance-row">
                              <td colSpan={visibleColCount}>
                                <div className="provenance-box">
                                  <div className="provenance-meta">
                                    <span>
                                      <strong>Statement:</strong> #{txn.statement_id}
                                    </span>
                                    <span>
                                      <strong>Page:</strong> {txn.page_number}
                                    </span>
                                    <span>
                                      <strong>Row:</strong> {txn.source_row_index}
                                    </span>
                                    {txn.post_date && (
                                      <span>
                                        <strong>Post Date:</strong> {txn.post_date}
                                      </span>
                                    )}
                                    {txn.reference && (
                                      <span>
                                        <strong>Ref:</strong> {txn.reference}
                                      </span>
                                    )}
                                  </div>
                                  <div className="provenance-raw">{txn.raw_text_line}</div>
                                  {txn.validation_errors.length > 0 && (
                                    <div style={{ marginTop: 8, color: 'var(--status-flag-fg)' }}>
                                      {txn.validation_errors.map((e, i) => (
                                        <div key={i}>
                                          <strong title={`Technical code: ${e.code}`}>
                                            {formatValidationCode(e.code)}
                                          </strong>
                                          : {e.message}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollableTable>

              {/* Approval / Audit Gate */}
              <div className="approval-bar">
                {isApproved ? (
                  <div style={{ fontSize: 13, color: 'var(--status-pass-fg)' }}>
                    <strong>Approved &amp; committed to ledger</strong>
                    {stmt.approved_at ? ` on ${formatTimestamp(stmt.approved_at)}` : ''}.
                    {stmt.approval_note && (
                      <div style={{ color: 'var(--ink-secondary)', marginTop: 4 }}>
                        Audit note: {stmt.approval_note}
                      </div>
                    )}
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
                          I reviewed the balance difference ({formatMoney(stmt.discrepancy, { sign: 'always' })}{' '}
                          {stmt.currency}) and want to approve anyway
                        </label>
                        <div className="field-group">
                          <label htmlFor="input-approval-note" className="field-label">
                            Audit note (required for flagged override)
                          </label>
                          <input
                            id="input-approval-note"
                            type="text"
                            className="input"
                            placeholder="e.g. Verified 0.01 AED bank-side summary rounding"
                            value={approvalNote}
                            onChange={(e) => setApprovalNote(e.target.value)}
                          />
                        </div>
                      </div>
                    )}

                    <div className="approval-bar-row">
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        {!confirmDelete ? (
                          <button
                            ref={deleteBtnRef}
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmDelete(true)}
                          >
                            Delete Staged Statement
                          </button>
                        ) : (
                          <>
                            <span style={{ fontSize: 12, color: 'var(--status-err-fg)', fontWeight: 600 }}>
                              Delete this staged statement?
                            </span>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={deleting}
                              onClick={() => void handleDelete()}
                            >
                              {deleting ? 'Deleting…' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={deleting}
                              onClick={() => {
                                restoreFocusRef.current = { kind: 'delete' };
                                setConfirmDelete(false);
                              }}
                            >
                              Cancel
                            </button>
                          </>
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
                          : `Approve & Commit ${activeRowCount} Row${activeRowCount === 1 ? '' : 's'} to Ledger`}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
