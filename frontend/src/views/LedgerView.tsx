import { Fragment, useEffect, useState } from 'react';
import {
  buildLedgerExportCsvUrl,
  listCategories,
  listLedgerTransactions,
  overrideTransactionCategory,
} from '../api/client';
import type {
  CategoryItem,
  EntryKind,
  LedgerListResponse,
  LedgerTransaction,
} from '../api/types';

const ENTRY_KIND_OPTIONS: EntryKind[] = [
  'EXPENSE',
  'REFUND',
  'FEE_INTEREST',
  'CARD_PAYMENT',
  'EPP_ADJUSTMENT',
  'CASHBACK',
  'INCOME',
  'TRANSFER',
];

interface LedgerViewProps {
  banks: string[];
  refreshToken: number;
  initialCategoryId?: number | null;
  initialUncategorizedOnly?: boolean;
  initialBank?: string;
  onLedgerChanged: () => void;
}

const PAGE_SIZE = 50;

export function LedgerView({
  banks,
  refreshToken,
  initialCategoryId = null,
  initialUncategorizedOnly = false,
  initialBank = '',
  onLedgerChanged,
}: LedgerViewProps) {
  const [bankFilter, setBankFilter] = useState(initialBank);
  const [categoryFilter, setCategoryFilter] = useState<string>(
    initialCategoryId ? String(initialCategoryId) : '',
  );
  const [entryKindFilter, setEntryKindFilter] = useState<string>('');
  const [uncategorizedOnly, setUncategorizedOnly] = useState(
    initialUncategorizedOnly,
  );
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [data, setData] = useState<LedgerListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingTxId, setSavingTxId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  useEffect(() => {
    setCategoryFilter(initialCategoryId ? String(initialCategoryId) : '');
    setUncategorizedOnly(initialUncategorizedOnly);
    setBankFilter(initialBank);
    setOffset(0);
  }, [initialCategoryId, initialUncategorizedOnly, initialBank]);

  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => {});
  }, [refreshToken]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    listLedgerTransactions({
      bank_name: bankFilter || undefined,
      category_id: categoryFilter ? Number(categoryFilter) : undefined,
      entry_kind: (entryKindFilter || undefined) as EntryKind | undefined,
      uncategorized_only: uncategorizedOnly || undefined,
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
  }, [
    bankFilter,
    categoryFilter,
    entryKindFilter,
    uncategorizedOnly,
    dateFrom,
    dateTo,
    search,
    offset,
    refreshToken,
  ]);

  async function handleCategoryChange(txn: LedgerTransaction, newCatId: number) {
    setSavingTxId(txn.id);
    setErrorMsg(null);
    const cat = categories.find((c) => c.id === newCatId);
    try {
      const updated = await overrideTransactionCategory(txn.id, {
        category_id: newCatId,
        entry_kind: cat ? cat.default_entry_kind : txn.entry_kind,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => (item.id === txn.id ? updated : item)),
            }
          : prev,
      );
      onLedgerChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to override category.');
    } finally {
      setSavingTxId(null);
    }
  }

  async function handleEntryKindChange(txn: LedgerTransaction, newKind: EntryKind) {
    setSavingTxId(txn.id);
    setErrorMsg(null);
    try {
      const updated = await overrideTransactionCategory(txn.id, {
        category_id: txn.category_id ?? undefined,
        entry_kind: newKind,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => (item.id === txn.id ? updated : item)),
            }
          : prev,
      );
      onLedgerChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update entry kind.');
    } finally {
      setSavingTxId(null);
    }
  }

  async function handleResetToRule(txn: LedgerTransaction) {
    setSavingTxId(txn.id);
    setErrorMsg(null);
    try {
      const updated = await overrideTransactionCategory(txn.id, {
        reset_to_rule: true,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => (item.id === txn.id ? updated : item)),
            }
          : prev,
      );
      onLedgerChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset to auto-rule.');
    } finally {
      setSavingTxId(null);
    }
  }

  const exportUrl = buildLedgerExportCsvUrl({
    bank_name: bankFilter || undefined,
    category_id: categoryFilter ? Number(categoryFilter) : undefined,
    entry_kind: (entryKindFilter || undefined) as EntryKind | undefined,
    uncategorized_only: uncategorizedOnly || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    search: search.trim() || undefined,
  });

  const totalCount = data?.total_count ?? 0;
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < totalCount;

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Approved Transaction Ledger</h1>
          <p className="page-lead">
            Committed transactions with deterministic categories, manual override
            protection, exact minor-unit totals, and PDF provenance.
          </p>
        </div>
        <a
          id="btn-ledger-export-csv"
          href={exportUrl}
          download="approved_ledger_export.csv"
          className="btn"
          style={{ textDecoration: 'none' }}
        >
          Export Filtered CSV
        </a>
      </div>

      <section className="surface surface-pad">
        <div className="toolbar">
          <input
            id="ledger-search"
            type="search"
            className="input"
            style={{ minWidth: 200, flex: 1 }}
            placeholder="Search merchant, description, or reference…"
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
          <select
            id="ledger-category-filter"
            className="select"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setUncategorizedOnly(false);
              setOffset(0);
            }}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            id="ledger-kind-filter"
            className="select mono"
            value={entryKindFilter}
            onChange={(e) => {
              setEntryKindFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All Entry Kinds</option>
            {ENTRY_KIND_OPTIONS.map((k) => (
              <option key={k} value={k}>
                {k}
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
          {(bankFilter ||
            categoryFilter ||
            entryKindFilter ||
            uncategorizedOnly ||
            dateFrom ||
            dateTo ||
            search) && (
            <button
              type="button"
              id="ledger-reset-filters"
              className="btn btn-sm"
              onClick={() => {
                setBankFilter('');
                setCategoryFilter('');
                setEntryKindFilter('');
                setUncategorizedOnly(false);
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

        {uncategorizedOnly && (
          <div
            style={{
              marginBottom: 12,
              fontSize: 12,
              color: 'var(--status-flag-fg)',
            }}
          >
            Showing <strong>Uncategorized</strong> rows only.
          </div>
        )}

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
            No approved transactions match these filters.
          </div>
        )}

        {!loading && data && data.items.length > 0 && (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Txn Date</th>
                    <th>Bank</th>
                    <th>Merchant / Description</th>
                    <th>Category</th>
                    <th>Kind</th>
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
                          <td>{txn.bank_name ?? '—'}</td>
                          <td>
                            <strong>{txn.merchant_normalized ?? txn.description}</strong>
                            {txn.merchant_normalized &&
                              txn.merchant_normalized !== txn.description && (
                                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                  {txn.description}
                                </div>
                              )}
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              <span
                                className="cat-dot"
                                style={{ backgroundColor: txn.category_color }}
                              />
                              <select
                                className="select input-sm"
                                disabled={savingTxId === txn.id}
                                value={txn.category_id ?? ''}
                                onChange={(e) =>
                                  void handleCategoryChange(txn, Number(e.target.value))
                                }
                              >
                                {categories.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                              {txn.is_manual_override && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  title="Manual override protected from re-apply. Click to reset to auto-rule."
                                  onClick={() => void handleResetToRule(txn)}
                                >
                                  Manual ↺
                                </button>
                              )}
                            </div>
                          </td>
                          <td>
                            <select
                              className="select input-sm mono"
                              disabled={savingTxId === txn.id}
                              value={txn.entry_kind}
                              onChange={(e) =>
                                void handleEntryKindChange(
                                  txn,
                                  e.target.value as EntryKind,
                                )
                              }
                            >
                              {ENTRY_KIND_OPTIONS.map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                            </select>
                          </td>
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
                                Post Date{' '}
                                <span className="mono">{txn.post_date ?? '—'}</span> · Ref{' '}
                                <span className="mono">{txn.reference ?? '—'}</span> ·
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
