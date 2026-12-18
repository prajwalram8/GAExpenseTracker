import { useEffect, useRef, useState } from 'react';
import {
  createCategory,
  createRule,
  deleteRule,
  listCategories,
  listRules,
  patchRule,
  previewRule,
  reapplyRules,
} from '../api/client';
import type {
  CategorizationRule,
  CategoryItem,
  EntryKind,
  MatchField,
  MatchType,
  RuleDirection,
  RulePreviewResponse,
} from '../api/types';
import { ScrollableTable } from '../components/ScrollableTable';
import {
  DIRECTION_LABELS,
  ENTRY_KIND_OPTIONS,
  MATCH_FIELD_LABELS,
  MATCH_TYPE_LABELS,
  formatEntryKind,
  formatMoney,
  getErrorMessage,
} from '../utils/format';
import { categoryColorStyle } from '../utils/theme';
import type { RulePrefillFromTransaction } from './LedgerView';

interface RulesViewProps {
  banks: string[];
  prefill?: RulePrefillFromTransaction | null;
  hasUnappliedChanges?: boolean;
  onUnappliedChangesChange?: (dirty: boolean) => void;
  onPrefillConsumed?: () => void;
  onRulesApplied: () => void;
}

function validateRegexClient(matchType: MatchType, pattern: string): string | null {
  if (matchType !== 'regex' || !pattern.trim()) return null;
  try {
    new RegExp(pattern.trim(), 'i');
    return null;
  } catch (err) {
    return err instanceof Error ? `Invalid regex: ${err.message}` : 'Invalid regex pattern.';
  }
}

export function RulesView({
  banks,
  prefill = null,
  hasUnappliedChanges: hasUnappliedChangesProp,
  onUnappliedChangesChange,
  onPrefillConsumed,
  onRulesApplied,
}: RulesViewProps) {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [rules, setRules] = useState<CategorizationRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [reapplying, setReapplying] = useState(false);
  const [localUnappliedChanges, setLocalUnappliedChanges] = useState(false);
  const hasUnappliedChanges = hasUnappliedChangesProp ?? localUnappliedChanges;

  function setUnappliedChanges(dirty: boolean) {
    setLocalUnappliedChanges(dirty);
    onUnappliedChangesChange?.(dirty);
  }

  // Rule Form State (used for both Create and Edit)
  const initialCategoryId =
    prefill?.categoryId && prefill.categoryId > 0 ? prefill.categoryId : 0;
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);
  const [ruleName, setRuleName] = useState(prefill?.name ?? '');
  const [priority, setPriority] = useState(prefill ? '40' : '50');
  const [matchField, setMatchField] = useState<MatchField>('description');
  const [matchType, setMatchType] = useState<MatchType>('contains');
  const [pattern, setPattern] = useState(prefill?.pattern ?? '');
  const [direction, setDirection] = useState<RuleDirection>(prefill?.direction ?? 'debit');
  const [bankFilter, setBankFilter] = useState(prefill?.bankFilter ?? '');
  const [categoryId, setCategoryId] = useState<number>(initialCategoryId);
  const [entryKind, setEntryKind] = useState<EntryKind>(prefill?.entryKind ?? 'EXPENSE');
  const [merchantNorm, setMerchantNorm] = useState(prefill?.merchantNormalized ?? '');
  const [savingRule, setSavingRule] = useState(false);

  // Refs prevent async loadAll() from overwriting active prefill, edit, or user selections.
  const preserveSelectionRef = useRef<boolean>(Boolean(prefill));
  const pendingPrefillKindRef = useRef<EntryKind | null>(prefill?.entryKind ?? null);
  const editingRuleIdRef = useRef<number | null>(null);
  const selectedCategoryIdRef = useRef<number>(initialCategoryId);

  // Dry-Run Preview State
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<RulePreviewResponse | null>(null);

  // Table interaction state
  const [ruleSearch, setRuleSearch] = useState('');
  const [expandedPatterns, setExpandedPatterns] = useState<Record<number, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // New Category Form State
  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<EntryKind>('EXPENSE');
  const [catColor, setCatColor] = useState('#0B7A5B');
  const [catIsSpend, setCatIsSpend] = useState(true);

  const formRef = useRef<HTMLElement | null>(null);
  const deleteBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const restoreDeleteFocusIdRef = useRef<number | null>(null);

  async function loadAll(initial = false) {
    if (initial) setLoading(true);
    setErrorMsg(null);
    try {
      const [cats, rls] = await Promise.all([listCategories(), listRules()]);
      setCategories(cats);
      setRules(rls);
      if (
        cats.length > 0 &&
        editingRuleIdRef.current === null &&
        selectedCategoryIdRef.current === 0
      ) {
        if (preserveSelectionRef.current) {
          const targetKind = pendingPrefillKindRef.current;
          const matchedCat =
            (targetKind && cats.find((c) => c.default_entry_kind === targetKind)) ||
            cats[0];
          selectedCategoryIdRef.current = matchedCat.id;
          setCategoryId((prev) => (prev > 0 ? prev : matchedCat.id));
        } else {
          selectedCategoryIdRef.current = cats[0].id;
          setCategoryId((prev) => (prev > 0 ? prev : cats[0].id));
          setEntryKind(cats[0].default_entry_kind);
        }
      }
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to load rules.'));
    } finally {
      if (initial) setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(true);
  }, []);

  useEffect(() => {
    if (confirmDeleteId === null && restoreDeleteFocusIdRef.current !== null) {
      const targetId = restoreDeleteFocusIdRef.current;
      restoreDeleteFocusIdRef.current = null;
      deleteBtnRefs.current[targetId]?.focus();
    }
  }, [confirmDeleteId]);

  useEffect(() => {
    if (confirmDeleteId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      restoreDeleteFocusIdRef.current = confirmDeleteId;
      setConfirmDeleteId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteId]);

  // Pre-fill form when launched from Ledger's "+ Rule" button.
  useEffect(() => {
    if (!prefill) return;
    preserveSelectionRef.current = true;
    pendingPrefillKindRef.current = prefill.entryKind;
    editingRuleIdRef.current = null;

    setEditingRuleId(null);
    setRuleName(prefill.name);
    setPriority('40');
    setMatchField('description');
    setMatchType('contains');
    setPattern(prefill.pattern);
    setDirection(prefill.direction);
    setBankFilter(prefill.bankFilter);
    setMerchantNorm(prefill.merchantNormalized);
    if (prefill.categoryId && prefill.categoryId > 0) {
      selectedCategoryIdRef.current = prefill.categoryId;
      setCategoryId(prefill.categoryId);
    }
    setEntryKind(prefill.entryKind);
    setPreviewResult(null);
    setStatusMsg(
      'Pre-filled from ledger transaction. Click "Preview Matches" to test, then save.',
    );
    onPrefillConsumed?.();
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [prefill, onPrefillConsumed]);

  function parsePriorityValue(raw: string): number {
    const trimmed = raw.trim();
    if (trimmed === '') return 50;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return 50;
    return Math.min(9999, Math.floor(parsed));
  }

  function resetRuleForm() {
    preserveSelectionRef.current = false;
    pendingPrefillKindRef.current = null;
    editingRuleIdRef.current = null;
    setEditingRuleId(null);
    setRuleName('');
    setPriority('50');
    setMatchField('description');
    setMatchType('contains');
    setPattern('');
    setDirection('debit');
    setBankFilter('');
    setMerchantNorm('');
    setPreviewResult(null);
  }

  function startEditRule(rule: CategorizationRule) {
    preserveSelectionRef.current = true;
    pendingPrefillKindRef.current = null;
    editingRuleIdRef.current = rule.id;
    selectedCategoryIdRef.current = rule.category_id;
    setEditingRuleId(rule.id);
    setRuleName(rule.name);
    setPriority(String(rule.priority));
    setMatchField(rule.match_field);
    setMatchType(rule.match_type);
    setPattern(rule.pattern);
    setDirection(rule.direction);
    setBankFilter(rule.bank_filter ?? '');
    setCategoryId(rule.category_id);
    setEntryKind(rule.entry_kind);
    setMerchantNorm(rule.merchant_normalized ?? '');
    setPreviewResult(null);
    setErrorMsg(null);
    setStatusMsg(null);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const regexError = validateRegexClient(matchType, pattern);

  async function handlePreview() {
    if (!pattern.trim() || !categoryId || regexError) return;
    setPreviewing(true);
    setErrorMsg(null);
    try {
      const res = await previewRule({
        priority: parsePriorityValue(priority),
        match_field: matchField,
        match_type: matchType,
        pattern: pattern.trim(),
        direction,
        bank_filter: bankFilter || null,
        category_id: categoryId,
        entry_kind: entryKind,
        merchant_normalized: merchantNorm.trim() || null,
        exclude_rule_id: editingRuleId,
      });
      setPreviewResult(res);
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to preview rule matches.'));
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSubmitRule(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleName.trim() || !pattern.trim() || !categoryId || regexError) return;
    setSavingRule(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const payload = {
      name: ruleName.trim(),
      priority: parsePriorityValue(priority),
      match_field: matchField,
      match_type: matchType,
      pattern: pattern.trim(),
      direction,
      bank_filter: bankFilter || null,
      category_id: categoryId,
      entry_kind: entryKind,
      merchant_normalized: merchantNorm.trim() || null,
    };
    try {
      if (editingRuleId !== null) {
        await patchRule(editingRuleId, payload);
        setStatusMsg(
          `Updated rule #${editingRuleId}. Click "Re-Apply Rules to Ledger" to update existing rows.`,
        );
      } else {
        await createRule(payload);
        setStatusMsg(
          'Rule added. Click "Re-Apply Rules to Ledger" to update existing rows.',
        );
      }
      resetRuleForm();
      setUnappliedChanges(true);
      await loadAll();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to save rule.'));
    } finally {
      setSavingRule(false);
    }
  }

  async function handleToggleActive(rule: CategorizationRule) {
    setErrorMsg(null);
    try {
      await patchRule(rule.id, { is_active: !rule.is_active });
      setUnappliedChanges(true);
      await loadAll();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to toggle rule.'));
    }
  }

  async function handleNudgePriority(rule: CategorizationRule, delta: number) {
    const nextPriority = Math.max(0, Math.min(9999, rule.priority + delta));
    if (nextPriority === rule.priority) return;
    setErrorMsg(null);
    try {
      await patchRule(rule.id, { priority: nextPriority });
      setUnappliedChanges(true);
      await loadAll();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to reorder rule priority.'));
    }
  }

  async function handleDeleteRule(rule: CategorizationRule) {
    setErrorMsg(null);
    try {
      await deleteRule(rule.id);
      if (editingRuleId === rule.id) resetRuleForm();
      restoreDeleteFocusIdRef.current = null;
      setConfirmDeleteId(null);
      setUnappliedChanges(true);
      setStatusMsg(`Deleted rule "${rule.name}".`);
      await loadAll();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to delete rule.'));
    }
  }

  async function handleReapply() {
    setReapplying(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const summary = await reapplyRules();
      setUnappliedChanges(false);
      setStatusMsg(
        `Re-evaluated ${summary.evaluated_count} rows: ${summary.updated_count} updated, ${summary.skipped_manual_count} manual override${summary.skipped_manual_count === 1 ? '' : 's'} preserved.`,
      );
      await loadAll();
      onRulesApplied();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to re-apply rules.'));
    } finally {
      setReapplying(false);
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!catName.trim()) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const created = await createCategory({
        name: catName.trim(),
        default_entry_kind: catKind,
        color_hex: catColor,
        is_spend: catIsSpend,
      });
      setCatName('');
      setCategoryId(created.id);
      setEntryKind(created.default_entry_kind);
      setStatusMsg(`Created category "${created.name}".`);
      await loadAll();
    } catch (err) {
      setErrorMsg(getErrorMessage(err, 'Failed to create category.'));
    }
  }

  // Track priority ties so users understand tie-break ordering (Priority ASC, then Rule ID ASC).
  const priorityCounts = new Map<number, number>();
  for (const r of rules) {
    priorityCounts.set(r.priority, (priorityCounts.get(r.priority) ?? 0) + 1);
  }

  const normalizedSearch = ruleSearch.trim().toLowerCase();
  const visibleRules = normalizedSearch
    ? rules.filter(
        (r) =>
          r.name.toLowerCase().includes(normalizedSearch) ||
          r.pattern.toLowerCase().includes(normalizedSearch) ||
          r.category_name.toLowerCase().includes(normalizedSearch) ||
          (r.merchant_normalized ?? '').toLowerCase().includes(normalizedSearch),
      )
    : rules;

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Categorization Rules</h1>
          <p className="page-lead">
            Rules run from lowest priority number to highest (ties break by oldest rule ID
            first). Manual overrides in your ledger are always protected.
          </p>
        </div>
        <button
          type="button"
          id="btn-reapply-rules"
          className="btn btn-primary"
          disabled={reapplying}
          onClick={() => void handleReapply()}
        >
          {reapplying
            ? 'Re-Applying…'
            : hasUnappliedChanges
              ? 'Re-Apply Rules to Ledger •'
              : 'Re-Apply Rules to Ledger'}
        </button>
      </div>

      {errorMsg && (
        <div className="error-banner" role="alert">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="success-banner" role="status">
          {statusMsg}
        </div>
      )}

      {/* Rule Builder (Create or Edit + Dry-Run Preview) */}
      <section ref={formRef} className="surface surface-pad">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            marginBottom: 12,
          }}
        >
          <div className="section-title" style={{ margin: 0 }}>
            {editingRuleId !== null
              ? `Edit Rule #${editingRuleId}`
              : 'Add Categorization Rule'}
          </div>
          {editingRuleId !== null && (
            <button type="button" className="btn btn-sm" onClick={resetRuleForm}>
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={(e) => void handleSubmitRule(e)} className="rule-form-grid">
          <div className="field-group">
            <label htmlFor="rule-name" className="field-label">
              Rule Name
            </label>
            <input
              id="rule-name"
              className="input"
              placeholder="e.g. Gym Membership"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              required
            />
          </div>

          <div className="field-group">
            <label htmlFor="rule-priority" className="field-label">
              Priority (0–9999)
            </label>
            <input
              id="rule-priority"
              type="number"
              min={0}
              max={9999}
              className="input mono"
              title="Lower numbers run first; ties break by rule ID"
              value={priority}
              onChange={(e) => {
                setPriority(e.target.value);
                setPreviewResult(null);
              }}
            />
          </div>

          <div className="field-group">
            <label htmlFor="rule-match-field" className="field-label">
              Match Field
            </label>
            <select
              id="rule-match-field"
              className="select"
              value={matchField}
              onChange={(e) => {
                setMatchField(e.target.value as MatchField);
                setPreviewResult(null);
              }}
            >
              <option value="description">Description</option>
              <option value="bank_name">Bank Name</option>
              <option value="reference">Reference</option>
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="rule-match-type" className="field-label">
              Match Style
            </label>
            <select
              id="rule-match-type"
              className="select"
              value={matchType}
              onChange={(e) => {
                setMatchType(e.target.value as MatchType);
                setPreviewResult(null);
              }}
            >
              <option value="contains">Contains</option>
              <option value="starts_with">Starts With</option>
              <option value="exact">Exact Match</option>
              <option value="regex">Regex</option>
            </select>
          </div>

          <div className="field-group" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="rule-pattern" className="field-label">
              Match Pattern
            </label>
            <input
              id="rule-pattern"
              className="input mono"
              placeholder={
                matchType === 'regex' ? 'e.g. fitness\\s+first|gymnation' : 'e.g. fitness first'
              }
              value={pattern}
              onChange={(e) => {
                setPattern(e.target.value);
                setPreviewResult(null);
              }}
              required
            />
            {regexError && (
              <span className="field-hint" style={{ color: 'var(--status-err-fg)' }}>
                {regexError}
              </span>
            )}
          </div>

          <div className="field-group">
            <label htmlFor="rule-direction" className="field-label">
              Direction
            </label>
            <select
              id="rule-direction"
              className="select"
              value={direction}
              onChange={(e) => {
                setDirection(e.target.value as RuleDirection);
                setPreviewResult(null);
              }}
            >
              <option value="debit">Debit Only</option>
              <option value="credit">Credit Only</option>
              <option value="any">Any Direction</option>
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="rule-bank-filter" className="field-label">
              Bank Scope
            </label>
            <select
              id="rule-bank-filter"
              className="select"
              value={bankFilter}
              onChange={(e) => {
                setBankFilter(e.target.value);
                setPreviewResult(null);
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
            <label htmlFor="rule-category" className="field-label">
              Assign Category
            </label>
            <select
              id="rule-category"
              className="select"
              value={categoryId}
              onChange={(e) => {
                const id = Number(e.target.value);
                preserveSelectionRef.current = true;
                pendingPrefillKindRef.current = null;
                selectedCategoryIdRef.current = id;
                setCategoryId(id);
                const cat = categories.find((c) => c.id === id);
                if (cat) setEntryKind(cat.default_entry_kind);
                setPreviewResult(null);
              }}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="rule-entry-kind" className="field-label">
              Transaction Type
            </label>
            <select
              id="rule-entry-kind"
              className="select"
              value={entryKind}
              onChange={(e) => {
                preserveSelectionRef.current = true;
                setEntryKind(e.target.value as EntryKind);
                setPreviewResult(null);
              }}
            >
              {ENTRY_KIND_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {formatEntryKind(k)}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="rule-merchant" className="field-label">
              Clean Merchant Name (Optional)
            </label>
            <input
              id="rule-merchant"
              className="input"
              placeholder="e.g. Fitness First"
              value={merchantNorm}
              onChange={(e) => setMerchantNorm(e.target.value)}
            />
          </div>

          <div
            style={{
              gridColumn: '1 / -1',
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              paddingTop: 4,
            }}
          >
            <button
              type="button"
              id="btn-preview-rule"
              className="btn"
              disabled={previewing || !pattern.trim() || !categoryId || Boolean(regexError)}
              onClick={() => void handlePreview()}
            >
              {previewing ? 'Testing…' : 'Preview Matches'}
            </button>
            <button
              type="submit"
              id="btn-add-rule"
              className="btn btn-primary"
              disabled={
                savingRule ||
                !ruleName.trim() ||
                !pattern.trim() ||
                !categoryId ||
                Boolean(regexError)
              }
            >
              {savingRule
                ? 'Saving…'
                : editingRuleId !== null
                  ? 'Save Changes'
                  : 'Add Rule'}
            </button>
          </div>
        </form>

        {/* Dry-Run Match Preview Panel */}
        {previewResult && (
          <div className="preview-box" role="status">
            <div style={{ fontWeight: 600, marginBottom: 6 }}>
              Dry-run preview: matches{' '}
              <span className="mono">{previewResult.match_count}</span> approved row
              {previewResult.match_count === 1 ? '' : 's'} —{' '}
              <span className="mono" style={{ color: 'var(--accent-primary)' }}>
                {previewResult.would_change_count}
              </span>{' '}
              would change category
              {previewResult.protected_manual_count > 0 && (
                <>
                  {' · '}
                  <span className="mono">{previewResult.protected_manual_count}</span> manual
                  override{previewResult.protected_manual_count === 1 ? '' : 's'} protected
                </>
              )}
              {previewResult.shadowed_count > 0 && (
                <>
                  {' · '}
                  <span className="mono" style={{ color: 'var(--status-flag-fg)' }}>
                    {previewResult.shadowed_count}
                  </span>{' '}
                  claimed by a higher-priority rule
                </>
              )}
            </div>

            {previewResult.samples.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <ScrollableTable>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col">Description</th>
                        <th scope="col" className="num">
                          Amount
                        </th>
                        <th scope="col">Effect</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewResult.samples.map((s) => (
                        <tr key={s.transaction_id}>
                          <td className="mono cell-nowrap">{s.transaction_date}</td>
                          <td>{s.description}</td>
                          <td className="num mono cell-nowrap">
                            {formatMoney(s.amount)} {s.currency}
                          </td>
                          <td className="cell-nowrap">
                            {s.is_manual_override ? (
                              <span className="badge badge-neutral">Manual override kept</span>
                            ) : s.shadowed_by_higher_priority ? (
                              <span className="badge badge-flag">
                                Higher-priority rule wins
                              </span>
                            ) : s.would_change ? (
                              <span>
                                {s.current_category_name} &rarr;{' '}
                                <strong>{s.proposed_category_name}</strong>
                              </span>
                            ) : (
                              <span style={{ color: 'var(--ink-muted)' }}>
                                Already {s.current_category_name}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollableTable>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Rules Table */}
      <section className="surface surface-pad">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <div className="section-title" style={{ margin: 0 }}>
            Active &amp; Paused Rules ({visibleRules.length}
            {normalizedSearch ? ` of ${rules.length}` : ''})
          </div>
          <div className="field-group" style={{ minWidth: 230 }}>
            <label htmlFor="rules-search" className="sr-only">
              Filter rules
            </label>
            <input
              id="rules-search"
              type="search"
              className="input input-sm"
              placeholder="Filter rules by name, pattern, or category…"
              value={ruleSearch}
              onChange={(e) => setRuleSearch(e.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <div className="stack-gap" aria-busy="true">
            <div className="skeleton-block" style={{ height: 180 }} />
          </div>
        ) : (
          <ScrollableTable>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col" title="Lower priority runs first; ties break by rule ID">
                    Priority
                  </th>
                  <th scope="col">Name</th>
                  <th scope="col">Match Condition</th>
                  <th scope="col">Dir</th>
                  <th scope="col">Category</th>
                  <th scope="col">Type</th>
                  <th scope="col">Merchant</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="sticky-actions-col">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRules.map((r) => {
                  const isLongPattern = r.pattern.length > 44;
                  const isPatExpanded = Boolean(expandedPatterns[r.id]);
                  const hasTie = (priorityCounts.get(r.priority) ?? 0) > 1;
                  const isConfirmingDel = confirmDeleteId === r.id;

                  return (
                    <tr
                      key={r.id}
                      style={!r.is_active ? { background: 'var(--bg-canvas)' } : undefined}
                    >
                      <td className="mono cell-nowrap">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <span
                            title={
                              hasTie
                                ? `Tied priority ${r.priority} — evaluated in Rule ID order (#${r.id})`
                                : `Priority ${r.priority} (Rule #${r.id})`
                            }
                          >
                            {r.priority}
                            {hasTie && (
                              <span style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>
                                {' '}
                                #{r.id}
                              </span>
                            )}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ padding: '1px 4px', fontSize: 11 }}
                            aria-label={`Raise priority of ${r.name}`}
                            title="Run earlier (priority −5)"
                            onClick={() => void handleNudgePriority(r, -5)}
                          >
                            &uarr;
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ padding: '1px 4px', fontSize: 11 }}
                            aria-label={`Lower priority of ${r.name}`}
                            title="Run later (priority +5)"
                            onClick={() => void handleNudgePriority(r, 5)}
                          >
                            &darr;
                          </button>
                        </div>
                      </td>
                      <td style={{ fontWeight: 600, wordBreak: 'break-word' }}>
                        {r.name}
                        {r.bank_filter && (
                          <div style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 400 }}>
                            Bank: {r.bank_filter}
                          </div>
                        )}
                      </td>
                      <td style={{ maxWidth: 260 }}>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 3 }}>
                          <span className="badge badge-neutral">
                            {MATCH_FIELD_LABELS[r.match_field]}
                          </span>
                          <span className="badge badge-neutral">
                            {MATCH_TYPE_LABELS[r.match_type]}
                          </span>
                        </div>
                        <div
                          className="mono"
                          style={{ fontSize: 11.5, wordBreak: 'break-word', color: 'var(--ink-secondary)' }}
                        >
                          {isLongPattern && !isPatExpanded
                            ? `${r.pattern.slice(0, 44)}…`
                            : r.pattern}
                        </div>
                        {isLongPattern && (
                          <button
                            type="button"
                            className="desc-expand-btn"
                            onClick={() =>
                              setExpandedPatterns((prev) => ({
                                ...prev,
                                [r.id]: !prev[r.id],
                              }))
                            }
                          >
                            {isPatExpanded ? 'Hide pattern' : 'Show full pattern'}
                          </button>
                        )}
                      </td>
                      <td className="cell-nowrap">{DIRECTION_LABELS[r.direction]}</td>
                      <td style={{ wordBreak: 'break-word' }}>
                        <span className="cat-pill-inline">
                          <span
                            className="cat-dot"
                            style={categoryColorStyle(r.category_color)}
                          />
                          {r.category_name}
                        </span>
                      </td>
                      <td style={{ fontSize: 12, wordBreak: 'break-word' }}>
                        {formatEntryKind(r.entry_kind)}
                      </td>
                      <td style={{ wordBreak: 'break-word' }}>{r.merchant_normalized ?? 'Auto'}</td>
                      <td className="cell-nowrap">
                        <span className={`badge ${r.is_active ? 'badge-pass' : 'badge-neutral'}`}>
                          {r.is_active ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td className="sticky-actions-col">
                        {isConfirmingDel ? (
                          <div className="table-actions-row">
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => void handleDeleteRule(r)}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                restoreDeleteFocusIdRef.current = r.id;
                                setConfirmDeleteId(null);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="table-actions-row">
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => startEditRule(r)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => void handleToggleActive(r)}
                            >
                              {r.is_active ? 'Pause' : 'Enable'}
                            </button>
                            <button
                              ref={(el) => {
                                deleteBtnRefs.current[r.id] = el;
                              }}
                              type="button"
                              className="btn btn-sm btn-ghost"
                              style={{ color: 'var(--status-err-fg)' }}
                              onClick={() => setConfirmDeleteId(r.id)}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollableTable>
        )}
      </section>

      {/* Categories Section */}
      <section className="surface surface-pad">
        <div className="section-title">Categories ({categories.length})</div>

        <form
          onSubmit={(e) => void handleCreateCategory(e)}
          className="toolbar"
          style={{ marginBottom: 14, alignItems: 'flex-end' }}
        >
          <div className="field-group">
            <label htmlFor="cat-name" className="field-label">
              New Category Name
            </label>
            <input
              id="cat-name"
              className="input"
              placeholder="e.g. Fitness & Sports"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              required
            />
          </div>

          <div className="field-group">
            <label htmlFor="cat-kind" className="field-label">
              Default Type
            </label>
            <select
              id="cat-kind"
              className="select"
              value={catKind}
              onChange={(e) => setCatKind(e.target.value as EntryKind)}
            >
              {ENTRY_KIND_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {formatEntryKind(k)}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="cat-color" className="field-label">
              Color
            </label>
            <input
              id="cat-color"
              type="color"
              value={catColor}
              onChange={(e) => setCatColor(e.target.value)}
              style={{
                width: 42,
                height: 34,
                padding: 2,
                border: '1px solid var(--border-strong)',
                borderRadius: 6,
                background: 'var(--bg-surface)',
              }}
            />
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              paddingBottom: 6,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={catIsSpend}
              onChange={(e) => setCatIsSpend(e.target.checked)}
            />
            Counts as Spend
          </label>

          <button type="submit" id="btn-add-category" className="btn btn-sm">
            Add Category
          </button>
        </form>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {categories.map((c) => (
            <span
              key={c.id}
              className="badge badge-neutral"
              style={{ padding: '5px 10px', gap: 7 }}
              title={`${c.name} · Default type: ${formatEntryKind(c.default_entry_kind)}`}
            >
              <span className="cat-dot" style={categoryColorStyle(c.color_hex)} />
              {c.name}
              <span className="mono" style={{ color: 'var(--ink-muted)' }}>
                ({c.transaction_count})
              </span>
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
