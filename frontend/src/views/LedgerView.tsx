import { Fragment, useEffect, useState } from 'react';
import { listLedgerTransactions } from '../api/client';
import type { LedgerListResponse } from '../api/types';

interface LedgerViewProps {
  banks: string[];
  refreshToken: number;
}

const PAGE_SIZE = 50;

export function LedgerView({ banks, refreshToken }: LedgerViewProps) {
  const [bankFilter, setBankFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const [data, setData] = useState<LedgerListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    listLedgerTransactions({
      bank_name: bankFilter || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      search: search.trim() || undefined,
      limit: PAGE_SIZE,
      offset,
    })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to query ledger.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bankFilter, dateFrom, dateTo, search, offset, refreshToken]);

  const totalCount = data?.total_count ?? 0;
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < totalCount;

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Approved Transaction Ledger</h1>
          <p className="page-lead">
            Read-only view of transactions explicitly approved from staging, with exact
            integer minor-unit totals and PDF provenance.
          </p>
        </div>
      </div>

      <section className="surface surface-pad">
        <div className="toolbar">
          <input
            id="ledger-search"
            type="search"
            className="input"
            style={{ minWidth: 220, flex: 1 }}
            placeholder="Search description or reference…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
          <select
            id="ledger-bank-filter"
            className="select"
            value={bankFilter}
            onChange={(e) => {
              setBankFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All Banks</option>
            {banks.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <input
            id="ledger-date-from"
            type="date"
            className="input mono"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setOffset(0);
            }}
          />
          <input
            id="ledger-date-to"
            type="date"
            className="input mono"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setOffset(0);
            }}
          />
          {(bankFilter || dateFrom || dateTo || search) && (
            <button
              type="button"
              id="ledger-reset-filters"
              className="btn btn-sm"
              onClick={() => {
                setBankFilter('');
                setDateFrom('');
                setDateTo('');
                setSearch('');
                setOffset(0);
              }}
            >
              Reset
            </button>
          )}
        </div>

        {data && (
          <div className="recon-grid">
            <div className="recon-cell">
              <div className="recon-label">Committed Rows</div>
              <div className="recon-value">{data.total_count}</div>
            </div>
            <div className="recon-cell">
              <div className="recon-label">Total Debits</div>
              <div className="recon-value amt-debit">{data.total_debits}</div>
            </div>
            <div className="recon-cell">
              <div className="recon-label">Total Credits</div>
              <div className="recon-value amt-credit">{data.total_credits}</div>
            </div>
            <div className="recon-cell">
              <div className="recon-label">Net Signed</div>
              <div className="recon-value">{data.net_amount}</div>
            </div>
          </div>
        )}

        {errorMsg && <div className="error-banner">{errorMsg}</div>}

        {loading && <div className="empty-state">Loading approved transactions…</div>}

        {!loading && data && data.items.length === 0 && (
          <div className="empty-state">
            No approved transactions found. Review and approve a staged statement first.
          </div>
        )}

        {!loading && data && data.items.length > 0 && (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Txn Date</th>
                    <th>Post Date</th>
                    <th>Bank</th>
                    <th>Description</th>
                    <th>Ref</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                    <th>Curr</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((txn) => {
                    const isOpen = expandedId === txn.id;
                    return (
                      <Fragment key={txn.id}>
                        <tr>
                          <td className="mono">{txn.transaction_date}</td>
                          <td className="mono">{txn.post_date ?? '—'}</td>
                          <td>{txn.bank_name ?? '—'}</td>
                          <td>{txn.description}</td>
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
                          <td className="mono">{txn.currency}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm mono"
                              onClick={() => setExpandedId(isOpen ? null : txn.id)}
                            >
                              S{txn.statement_id}·P{txn.page_number}·R{txn.source_row_index}
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="provenance-row">
                            <td colSpan={9}>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: 'var(--ink-secondary)',
                                }}
                              >
                                Approved at <span className="mono">{txn.approved_at}</span> ·
                                Account{' '}
                                <span className="mono">
                                  {txn.account_number_masked ?? '—'}
                                </span>
                              </div>
                              <pre className="raw-line-pre">{txn.raw_text_line}</pre>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalCount > PAGE_SIZE && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 12,
                  fontSize: 12,
                  color: 'var(--ink-secondary)',
                }}
              >
                <span>
                  Showing {offset + 1}–{Math.min(offset + PAGE_SIZE, totalCount)} of{' '}
                  {totalCount}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!hasPrev}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!hasNext}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
