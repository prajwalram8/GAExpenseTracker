import { Fragment, useEffect, useRef, useState } from 'react';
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
  RuleDirection,
} from '../api/types';
import { DateRangeControl } from '../components/DateRangeControl';
import { ScrollableTable } from '../components/ScrollableTable';
import {
  ENTRY_KIND_OPTIONS,
  formatEntryKind,
  formatMoney,
  formatTimestamp,
  getErrorMessage,
  isZeroAmount,
} from '../utils/format';
import { categoryColorStyle } from '../utils/theme';

export interface RulePrefillFromTransaction {
  name: string;
  pattern: string;
  direction: RuleDirection;
  bankFilter: string;
  merchantNormalized: string;
  categoryId: number | null;
  entryKind: EntryKind;
}

interface LedgerViewProps {
  banks: string[];
  refreshToken: number;
  initialCategoryId?: number | null;
  initialUncategorizedOnly?: boolean;
  initialBank?: string;
  initialSearch?: string;
  initialDateFrom?: string;
  initialDateTo?: string;
  onLedgerMutated: () => void;
  onCreateRuleFromTransaction: (prefill: RulePrefillFromTransaction) => void;
}

const PAGE_SIZE = 50;

export function LedgerView({
  banks,
  refreshToken,
  initialCategoryId = null,
  initialUncategorizedOnly = false,
  initialBank = '',
  initialSearch = '',
  initialDateFrom = '',
  initialDateTo = '',
  onLedgerMutated,
  onCreateRuleFromTransaction,
}: LedgerViewProps) {
  const [bankFilter, setBankFilter] = useState(initialBank);
  const [categoryFilter, setCategoryFilter] = useState<string>(
    initialCategoryId ? String(initialCategoryId) : '',
  );
  const [entryKindFilter, setEntryKindFilter] = useState<string>('');
  const [uncategorizedOnly, setUncategorizedOnly] = useState(initialUncategorizedOnly);
  const [dateFrom, setDateFrom] = useState(initialDateFrom);
  const [dateTo, setDateTo] = useState(initialDateTo);
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [offset, setOffset] = useState(0);

  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [data, setData] = useState<LedgerListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Click-to-edit state for a single transaction row
  const [editingTxId, setEditingTxId] = useState<number | null>(null);
  const [editCategoryId, setEditCategoryId] = useState<string>('');
  const [editEntryKind, setEditEntryKind] = useState<EntryKind>('EXPENSE');
  const [savingTxId, setSavingTxId] = useState<number | null>(null);

  const tableTopRef = useRef<HTMLDivElement | null>(null);
  const categoryPillRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const sourceBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const restoreFocusRef = useRef<{ kind: 'category' | 'source'; id: number } | null>(
    null,
  );

  useEffect(() => {
    const pending = restoreFocusRef.current;
    if (!pending) return;
    if (pending.kind === 'category' && editingTxId === null) {
      restoreFocusRef.current = null;
      categoryPillRefs.current[pending.id]?.focus();
    } else if (pending.kind === 'source' && expandedId === null) {
      restoreFocusRef.current = null;
      sourceBtnRefs.current[pending.id]?.focus();
    }
  }, [editingTxId, expandedId]);

  useEffect(() => {
    if (editingTxId === null && expandedId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingTxId !== null) {
        e.preventDefault();
        restoreFocusRef.current = { kind: 'category', id: editingTxId };
        setEditingTxId(null);
      } else if (expandedId !== null) {
        e.preventDefault();
        restoreFocusRef.current = { kind: 'source', id: expandedId };
        setExpandedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTxId, expandedId]);

  useEffect(() => {
    setCategoryFilter(initialCategoryId ? String(initialCategoryId) : '');
    setUncategorizedOnly(initialUncategorizedOnly);
    setBankFilter(initialBank);
    setSearchInput(initialSearch);
    setDebouncedSearch(initialSearch);
    setDateFrom(initialDateFrom);
    setDateTo(initialDateTo);
    setOffset(0);
  }, [
    initialCategoryId,
    initialUncategorizedOnly,
    initialBank,
    initialSearch,
    initialDateFrom,
    initialDateTo,
  ]);

  // 250ms search debounce so typing never triggers a request per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    listCategories()
      .then((cats) => {
        if (active) setCategories(cats);
      })
      .catch((err) => {
        if (active) setErrorMsg(getErrorMessage(err, 'Failed to load categories.'));
      });
    return () => {
      active = false;
    };
  }, [refreshToken]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorMsg(null);

    listLedgerTransactions(
      {
        bank_name: bankFilter || undefined,
        category_id: categoryFilter ? Number(categoryFilter) : undefined,
        entry_kind: (entryKindFilter || undefined) as EntryKind | undefined,
        uncategorized_only: uncategorizedOnly || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        search: debouncedSearch.trim() || undefined,
        limit: PAGE_SIZE,
        offset,
      },
      controller.signal,
    )
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMsg(getErrorMessage(err, 'Failed to load approved ledger.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    bankFilter,
    categoryFilter,
    entryKindFilter,
    uncategorizedOnly,
    dateFrom,
    dateTo,
    debouncedSearch,
    offset,
    refreshToken,
  ]);

  function openRowEditor(txn: LedgerTransaction) {
    setEditingTxId(txn.id);
    setEditCategoryId(txn.category_id !== null ? String(txn.category_id) : '');
    setEditEntryKind(txn.entry_kind);
    setErrorMsg(null);
  }

  function handleDraftCategorySelect(txn: LedgerTransaction, rawVal: string) {
    setEditCategoryId(rawVal);
    if (!rawVal) return;
    const cat = categories.find((c) => c.id === Number(rawVal));
    if (!cat) return;
    // Preserve REFUND kind when recategorizing a credit transaction into an EXPENSE category.
    const isCredit = txn.credit_minor > 0 && txn.debit_minor === 0;
    if (isCredit && cat.default_entry_kind === 'EXPENSE' && editEntryKind === 'REFUND') {
      return;
    }
    setEditEntryKind(cat.default_entry_kind);
  }

  async function saveRowOverride(txn: LedgerTransaction) {
    if (!editCategoryId) {
      setErrorMsg('Select a category before saving.');
      return;
    }
    setSavingTxId(txn.id);
    setErrorMsg(null);
    try {
      const updated = await overrideTransactionCategory(txn.id, {
        category_id: Number(editCategoryId),
        entry_kind: editEntryKind,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => (item.id === txn.id ? updated : item)),
            }
          : prev,
      );
      setEditingTxId(null);
      onLedgerMutated();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to save category change.'));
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
      setEditingTxId(null);
      onLedgerMutated();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to reset transaction to auto-rule.'));
    } finally {
      setSavingTxId(null);
    }
  }

  function triggerCreateRule(txn: LedgerTransaction) {
    const cleanMerchant = (txn.merchant_normalized || txn.description).trim();
    const isCredit = txn.credit_minor > 0 && txn.debit_minor === 0;
    onCreateRuleFromTransaction({
      name: cleanMerchant.slice(0, 60),
      pattern: cleanMerchant.toLowerCase(),
      direction: isCredit ? 'credit' : 'debit',
      bankFilter: txn.bank_name ?? '',
      merchantNormalized: cleanMerchant.slice(0, 60),
      categoryId: txn.category_id,
      entryKind: txn.entry_kind,
    });
  }

  const totalCount = data?.total_count ?? 0;
  const pageNum = Math.floor(offset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < totalCount;
  const hasActiveFilters = Boolean(
    bankFilter ||
      categoryFilter ||
      entryKindFilter ||
      uncategorizedOnly ||
      dateFrom ||
      dateTo ||
      searchInput,
  );

  const exportUrl = buildLedgerExportCsvUrl({
    bank_name: bankFilter || undefined,
    category_id: categoryFilter ? Number(categoryFilter) : undefined,
    entry_kind: (entryKindFilter || undefined) as EntryKind | undefined,
    uncategorized_only: uncategorizedOnly || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    search: debouncedSearch.trim() || undefined,
  });

  function changePage(nextOffset: number) {
    setOffset(nextOffset);
    tableTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div ref={tableTopRef}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Approved Transaction Ledger</h1>
          <p className="page-lead">
            Verified transactions from your approved statements. Click any category pill
            to override it, or turn any row into a reusable rule.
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

      <div className="surface surface-pad">
        {/* Labeled Filter Bar */}
        <div className="toolbar" style={{ alignItems: 'flex-end' }}>
          <div className="field-group" style={{ flex: '1 1 210px' }}>
            <label htmlFor="ledger-search" className="field-label">
              Search
            </label>
            <input
              id="ledger-search"
              type="search"
              className="input"
              placeholder="Merchant, description, or reference…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label htmlFor="ledger-bank-filter" className="field-label">
              Bank / Card
            </label>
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
          </div>

          <div className="field-group">
            <label htmlFor="ledger-category-filter" className="field-label">
              Category
            </label>
            <select
              id="ledger-category-filter"
              className="select"
              value={uncategorizedOnly ? '__UNCAT__' : categoryFilter}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '__UNCAT__') {
                  setUncategorizedOnly(true);
                  setCategoryFilter('');
                } else {
                  setUncategorizedOnly(false);
                  setCategoryFilter(v);
                }
                setOffset(0);
              }}
            >
              <option value="">All Categories</option>
              <option value="__UNCAT__">Uncategorized Only</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="ledger-kind-filter" className="field-label">
              Type
            </label>
            <select
              id="ledger-kind-filter"
              className="select"
              value={entryKindFilter}
              onChange={(e) => {
                setEntryKindFilter(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">All Types</option>
              {ENTRY_KIND_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {formatEntryKind(k)}
                </option>
              ))}
            </select>
          </div>

          <DateRangeControl
            idPrefix="ledger"
            dateFrom={dateFrom}
            dateTo={dateTo}
            onChangeFrom={(val) => {
              setDateFrom(val);
              setOffset(0);
            }}
            onChangeTo={(val) => {
              setDateTo(val);
              setOffset(0);
            }}
          />

          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setBankFilter('');
                setCategoryFilter('');
                setEntryKindFilter('');
                setUncategorizedOnly(false);
                setDateFrom('');
                setDateTo('');
                setSearchInput('');
                setDebouncedSearch('');
                setOffset(0);
              }}
            >
              Clear Filters
            </button>
          )}
        </div>

        {/* Summary Cards: Real Spend, Card Payments & Refunds separated cleanly */}
        {data && (
          <div className="recon-strip" style={{ marginBottom: 14 }}>
            <div className="recon-card">
              <span className="recon-label">Matching Rows</span>
              <span className="recon-val mono">{data.total_count}</span>
            </div>
            <div className="recon-card">
              <span
                className="recon-label"
                title="Expenses + Fees & Interest minus Refunds (excludes card bill payments and installment transfers)"
              >
                Real Spend
              </span>
              <span className="recon-val mono amount-debit">
                {!isZeroAmount(data.real_spend)
                  ? formatMoney(data.real_spend, { sign: 'debit' })
                  : '0.00'}
              </span>
            </div>
            <div className="recon-card">
              <span
                className="recon-label"
                title="Credit card bill payments kept separate from spending"
              >
                Card Payments
              </span>
              <span className="recon-val mono">
                {formatMoney(data.card_payments)}
              </span>
            </div>
            <div className="recon-card">
              <span
                className="recon-label"
                title="Merchant refunds, cashback redemptions, and income credits"
              >
                Refunds &amp; Credits
              </span>
              <span
                className={`recon-val mono${!isZeroAmount(data.refunds_credits) ? ' amount-credit' : ''}`}
              >
                {!isZeroAmount(data.refunds_credits)
                  ? formatMoney(data.refunds_credits, { sign: 'credit' })
                  : '0.00'}
              </span>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="error-banner" role="alert">
            {errorMsg}
          </div>
        )}

        {loading && !data && (
          <div className="stack-gap" aria-busy="true" aria-label="Loading ledger">
            <div className="skeleton-block" style={{ height: 220 }} />
          </div>
        )}

        {data && data.items.length === 0 && (
          <div className="empty-state">
            {hasActiveFilters
              ? 'No approved transactions match your current filters.'
              : 'No approved transactions yet. Approve a staged statement in Staging Review to populate your ledger.'}
          </div>
        )}

        {data && data.items.length > 0 && (
          <div className={loading ? 'busy-fade' : undefined}>
            <ScrollableTable>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Bank</th>
                    <th scope="col" className="desc-col">
                      Merchant / Description
                    </th>
                    <th scope="col">Category</th>
                    <th scope="col" className="num">
                      Debit
                    </th>
                    <th scope="col" className="num">
                      Credit
                    </th>
                    <th scope="col">Curr</th>
                    <th scope="col">Source</th>
                    <th scope="col" className="sticky-actions-col">
                      Rule
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((txn) => {
                    const isExpanded = expandedId === txn.id;
                    const isEditing = editingTxId === txn.id;
                    const isSaving = savingTxId === txn.id;
                    const showKindTag = txn.entry_kind !== 'EXPENSE';

                    return (
                      <Fragment key={txn.id}>
                        <tr>
                          <td className="mono cell-nowrap">{txn.transaction_date}</td>
                          <td style={{ wordBreak: 'break-word' }}>{txn.bank_name ?? 'Unknown'}</td>
                          <td className="desc-col">
                            <div style={{ fontWeight: 600 }}>
                              {txn.merchant_normalized || txn.description}
                            </div>
                            {txn.merchant_normalized &&
                              txn.merchant_normalized.toLowerCase() !==
                                txn.description.toLowerCase() && (
                                <div
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--ink-muted)',
                                    marginTop: 1,
                                  }}
                                >
                                  {txn.description}
                                </div>
                              )}
                          </td>
                          <td>
                            {isEditing ? (
                              <div className="inline-editor-box">
                                <select
                                  className="select input-sm"
                                  aria-label={`Category for ${txn.merchant_normalized || txn.description}`}
                                  disabled={isSaving}
                                  value={editCategoryId}
                                  onChange={(e) =>
                                    handleDraftCategorySelect(txn, e.target.value)
                                  }
                                >
                                  <option value="">Uncategorized</option>
                                  {categories.map((c) => (
                                    <option key={c.id} value={String(c.id)}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  className="select input-sm"
                                  aria-label={`Transaction type for ${txn.merchant_normalized || txn.description}`}
                                  disabled={isSaving}
                                  value={editEntryKind}
                                  onChange={(e) =>
                                    setEditEntryKind(e.target.value as EntryKind)
                                  }
                                >
                                  {ENTRY_KIND_OPTIONS.map((k) => (
                                    <option key={k} value={k}>
                                      {formatEntryKind(k)}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={isSaving}
                                  onClick={() => void saveRowOverride(txn)}
                                >
                                  Save
                                </button>
                                {txn.is_manual_override && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={isSaving}
                                    onClick={() => void handleResetToRule(txn)}
                                    title="Clear manual override and re-run categorization rules"
                                  >
                                    Reset to Auto
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => {
                                    restoreFocusRef.current = {
                                      kind: 'category',
                                      id: txn.id,
                                    };
                                    setEditingTxId(null);
                                  }}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  flexWrap: 'wrap',
                                  gap: 6,
                                }}
                              >
                                <button
                                  ref={(el) => {
                                    categoryPillRefs.current[txn.id] = el;
                                  }}
                                  type="button"
                                  className="category-pill-btn"
                                  onClick={() => openRowEditor(txn)}
                                  title="Click to change category or transaction type"
                                >
                                  <span
                                    className="cat-dot"
                                    style={categoryColorStyle(txn.category_color)}
                                  />
                                  <span>{txn.category_name}</span>
                                </button>
                                {showKindTag && (
                                  <span
                                    className="badge badge-neutral"
                                    title={`Transaction type: ${formatEntryKind(txn.entry_kind)}`}
                                  >
                                    {formatEntryKind(txn.entry_kind)}
                                  </span>
                                )}
                                {txn.is_manual_override && (
                                  <span
                                    className="badge badge-flag"
                                    title="Manually overridden — protected when rules are re-applied"
                                  >
                                    Manual
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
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
                          <td className="mono cell-nowrap">{txn.currency}</td>
                          <td className="cell-nowrap">
                            <button
                              ref={(el) => {
                                sourceBtnRefs.current[txn.id] = el;
                              }}
                              type="button"
                              className="btn btn-sm btn-ghost mono"
                              aria-expanded={isExpanded}
                              onClick={() => setExpandedId(isExpanded ? null : txn.id)}
                              title="Inspect original PDF line & provenance"
                            >
                              S{txn.statement_id}·P{txn.page_number}·R{txn.source_row_index}
                            </button>
                          </td>
                          <td className="sticky-actions-col">
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => triggerCreateRule(txn)}
                              title={`Create a categorization rule from "${txn.merchant_normalized || txn.description}"`}
                            >
                              + Rule
                            </button>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="provenance-row">
                            <td colSpan={9}>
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
                                  <span>
                                    <strong>Type:</strong> {formatEntryKind(txn.entry_kind)}
                                  </span>
                                  <span>
                                    <strong>Rule:</strong>{' '}
                                    {txn.is_manual_override
                                      ? 'Manual override'
                                      : txn.matched_rule_id
                                        ? `Rule #${txn.matched_rule_id}`
                                        : 'Fallback'}
                                  </span>
                                  <span>
                                    <strong>Approved:</strong> {formatTimestamp(txn.approved_at)}
                                  </span>
                                </div>
                                <div className="provenance-raw">{txn.raw_text_line}</div>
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

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                marginTop: 14,
                fontSize: 12.5,
                color: 'var(--ink-secondary)',
              }}
            >
              <span>
                Showing {offset + 1}–{Math.min(offset + data.items.length, totalCount)} of{' '}
                {totalCount} · Page {pageNum} of {totalPages}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!hasPrev}
                  onClick={() => changePage(Math.max(0, offset - PAGE_SIZE))}
                >
                  &larr; Previous
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!hasNext}
                  onClick={() => changePage(offset + PAGE_SIZE)}
                >
                  Next &rarr;
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
