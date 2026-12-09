import { useEffect, useState } from 'react';
import {
  createCategory,
  createRule,
  deleteRule,
  listCategories,
  listRules,
  patchRule,
  reapplyRules,
} from '../api/client';
import type {
  CategorizationRule,
  CategoryItem,
  EntryKind,
  MatchField,
  MatchType,
  RuleDirection,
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

interface RulesViewProps {
  banks: string[];
  onRulesApplied: () => void;
}

export function RulesView({ banks, onRulesApplied }: RulesViewProps) {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [rules, setRules] = useState<CategorizationRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [reapplying, setReapplying] = useState(false);

  // New Rule Form State
  const [ruleName, setRuleName] = useState('');
  const [priority, setPriority] = useState('50');
  const [matchField, setMatchField] = useState<MatchField>('description');
  const [matchType, setMatchType] = useState<MatchType>('contains');
  const [pattern, setPattern] = useState('');
  const [direction, setDirection] = useState<RuleDirection>('debit');
  const [bankFilter, setBankFilter] = useState('');
  const [categoryId, setCategoryId] = useState<number>(0);
  const [entryKind, setEntryKind] = useState<EntryKind>('EXPENSE');
  const [merchantNorm, setMerchantNorm] = useState('');

  // New Category Form State
  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<EntryKind>('EXPENSE');
  const [catColor, setCatColor] = useState('#0f766e');
  const [catIsSpend, setCatIsSpend] = useState(true);

  async function loadAll() {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [cats, rls] = await Promise.all([listCategories(), listRules()]);
      setCategories(cats);
      setRules(rls);
      if (categoryId === 0 && cats.length > 0) {
        setCategoryId(cats[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load rules.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleName.trim() || !pattern.trim() || !categoryId) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await createRule({
        name: ruleName.trim(),
        priority: Number(priority) || 50,
        match_field: matchField,
        match_type: matchType,
        pattern: pattern.trim(),
        direction,
        bank_filter: bankFilter || null,
        category_id: categoryId,
        entry_kind: entryKind,
        merchant_normalized: merchantNorm.trim() || null,
      });
      setRuleName('');
      setPattern('');
      setMerchantNorm('');
      setStatusMsg('Rule created. Click "Re-Apply Rules to Ledger" to update existing rows.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create rule.');
    }
  }

  async function handleToggleActive(rule: CategorizationRule) {
    setErrorMsg(null);
    try {
      await patchRule(rule.id, { is_active: !rule.is_active });
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to toggle rule.');
    }
  }

  async function handleDeleteRule(ruleId: number) {
    setErrorMsg(null);
    try {
      await deleteRule(ruleId);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete rule.');
    }
  }

  async function handleReapply() {
    setReapplying(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await reapplyRules();
      setStatusMsg(
        `Evaluated ${res.evaluated_count} ledger rows: updated ${res.updated_count}, preserved ${res.skipped_manual_count} manual overrides.`,
      );
      await loadAll();
      onRulesApplied();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to re-apply rules.');
    } finally {
      setReapplying(false);
    }
  }

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!catName.trim()) return;
    setErrorMsg(null);
    try {
      const created = await createCategory({
        name: catName.trim(),
        default_entry_kind: catKind,
        color_hex: catColor,
        is_spend: catIsSpend,
      });
      setCatName('');
      setStatusMsg(`Created category "${created.name}".`);
      await loadAll();
      onRulesApplied();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create category.');
    }
  }

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Categorization Rules Engine</h1>
          <p className="page-lead">
            Deterministic, priority-ordered rules evaluated top-to-bottom. Lower priority
            numbers run first. Manual ledger overrides are always preserved.
          </p>
        </div>
        <button
          type="button"
          id="btn-reapply-rules"
          className="btn btn-primary"
          disabled={reapplying}
          onClick={() => void handleReapply()}
        >
          {reapplying ? 'Re-Applying…' : 'Re-Apply Rules to Ledger'}
        </button>
      </div>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}
      {statusMsg && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 6,
            background: 'var(--status-pass-bg)',
            border: '1px solid var(--status-pass-border)',
            color: 'var(--status-pass-fg)',
            fontSize: 13,
          }}
        >
          {statusMsg}
        </div>
      )}

      {/* Create Rule Form */}
      <section className="surface surface-pad">
        <h2 className="section-heading">Add Categorization Rule</h2>
        <form className="rule-form-grid" onSubmit={(e) => void handleAddRule(e)}>
          <input
            id="rule-name"
            className="input"
            placeholder="Rule name (e.g. Gym Membership)"
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            required
          />
          <input
            id="rule-priority"
            type="number"
            min={1}
            max={9999}
            className="input mono"
            placeholder="Priority"
            title="Lower runs first (10 = card mechanics, 50 = merchants)"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          />
          <select
            id="rule-match-field"
            className="select"
            value={matchField}
            onChange={(e) => setMatchField(e.target.value as MatchField)}
          >
            <option value="description">Description</option>
            <option value="bank_name">Bank Name</option>
            <option value="reference">Reference</option>
          </select>
          <select
            id="rule-match-type"
            className="select"
            value={matchType}
            onChange={(e) => setMatchType(e.target.value as MatchType)}
          >
            <option value="contains">Contains</option>
            <option value="regex">Regex</option>
            <option value="starts_with">Starts With</option>
            <option value="exact">Exact</option>
          </select>
          <input
            id="rule-pattern"
            className="input mono"
            placeholder="Pattern (e.g. fitness first)"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            required
          />
          <select
            id="rule-direction"
            className="select"
            value={direction}
            onChange={(e) => setDirection(e.target.value as RuleDirection)}
          >
            <option value="debit">Debit Only</option>
            <option value="credit">Credit Only</option>
            <option value="any">Any Direction</option>
          </select>
          <select
            id="rule-bank-filter"
            className="select"
            value={bankFilter}
            onChange={(e) => setBankFilter(e.target.value)}
          >
            <option value="">All Banks</option>
            {banks.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select
            id="rule-category"
            className="select"
            value={categoryId}
            onChange={(e) => {
              const id = Number(e.target.value);
              setCategoryId(id);
              const matched = categories.find((c) => c.id === id);
              if (matched) setEntryKind(matched.default_entry_kind);
            }}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            id="rule-entry-kind"
            className="select mono"
            value={entryKind}
            onChange={(e) => setEntryKind(e.target.value as EntryKind)}
          >
            {ENTRY_KIND_OPTIONS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input
            id="rule-merchant"
            className="input"
            placeholder="Normalized merchant (optional)"
            value={merchantNorm}
            onChange={(e) => setMerchantNorm(e.target.value)}
          />
          <button type="submit" id="btn-add-rule" className="btn btn-primary">
            Add Rule
          </button>
        </form>
      </section>

      {/* Rules Table */}
      <section className="surface surface-pad">
        <h2 className="section-heading">Active &amp; Paused Rules ({rules.length})</h2>
        {loading ? (
          <div className="empty-state">Loading rules…</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="num">Prio</th>
                  <th>Name</th>
                  <th>Match</th>
                  <th>Dir</th>
                  <th>Category</th>
                  <th>Entry Kind</th>
                  <th>Merchant</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} style={{ opacity: r.is_active ? 1 : 0.55 }}>
                    <td className="num">{r.priority}</td>
                    <td>
                      <strong>{r.name}</strong>
                      {r.bank_filter && (
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          Bank: {r.bank_filter}
                        </div>
                      )}
                    </td>
                    <td className="mono" style={{ maxWidth: 260, wordBreak: 'break-word' }}>
                      <span className="badge badge-neutral">{r.match_type}</span>{' '}
                      {r.pattern}
                    </td>
                    <td className="mono">{r.direction}</td>
                    <td>
                      <span className="cat-pill-inline">
                        <span
                          className="cat-dot"
                          style={{ backgroundColor: r.category_color }}
                        />
                        {r.category_name}
                      </span>
                    </td>
                    <td className="mono">{r.entry_kind}</td>
                    <td>{r.merchant_normalized ?? 'Auto'}</td>
                    <td>
                      <span
                        className={`badge ${r.is_active ? 'badge-pass' : 'badge-neutral'}`}
                      >
                        {r.is_active ? 'Active' : 'Paused'}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void handleToggleActive(r)}
                      >
                        {r.is_active ? 'Pause' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ color: 'var(--status-err-fg)' }}
                        onClick={() => void handleDeleteRule(r.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Custom Category Creator */}
      <section className="surface surface-pad">
        <h2 className="section-heading">Categories ({categories.length})</h2>
        <form
          className="toolbar"
          style={{ marginBottom: 14 }}
          onSubmit={(e) => void handleAddCategory(e)}
        >
          <input
            id="cat-name-input"
            className="input"
            placeholder="New category name (e.g. Fitness & Wellness)"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            required
          />
          <select
            id="cat-kind-select"
            className="select mono"
            value={catKind}
            onChange={(e) => setCatKind(e.target.value as EntryKind)}
          >
            {ENTRY_KIND_OPTIONS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input
            id="cat-color-input"
            type="color"
            value={catColor}
            onChange={(e) => setCatColor(e.target.value)}
            style={{ width: 38, height: 34, border: '1px solid var(--border-strong)', borderRadius: 6 }}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={catIsSpend}
              onChange={(e) => setCatIsSpend(e.target.checked)}
            />
            Counts as Spend
          </label>
          <button type="submit" id="btn-add-category" className="btn">
            Add Category
          </button>
        </form>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {categories.map((c) => (
            <span
              key={c.id}
              className="badge badge-neutral"
              style={{ gap: 6, padding: '4px 10px' }}
            >
              <span className="cat-dot" style={{ backgroundColor: c.color_hex }} />
              {c.name}
              <span className="mono" style={{ opacity: 0.7 }}>
                ({c.transaction_count})
              </span>
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
