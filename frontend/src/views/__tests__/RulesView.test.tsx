import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import type { CategoryItem } from '../../api/types';
import { listCategories, listRules } from '../../api/client';
import { RulesView } from '../RulesView';
import type { RulePrefillFromTransaction } from '../LedgerView';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    listCategories: vi.fn(),
    listRules: vi.fn(),
  };
});

const CATEGORIES: CategoryItem[] = [
  {
    id: 1,
    slug: 'dining_delivery',
    name: 'Dining & Delivery',
    default_entry_kind: 'EXPENSE',
    color_hex: '#e11d48',
    is_spend: true,
    is_system: true,
    transaction_count: 3,
  },
  {
    id: 12,
    slug: 'epp_adjustment',
    name: 'EPP / Installment Adjustment',
    default_entry_kind: 'EPP_ADJUSTMENT',
    color_hex: '#64748b',
    is_spend: false,
    is_system: true,
    transaction_count: 1,
  },
];

let resolveCats: (cats: CategoryItem[]) => void = () => {};

beforeEach(() => {
  vi.mocked(listCategories).mockImplementation(
    () =>
      new Promise<CategoryItem[]>((resolve) => {
        resolveCats = resolve;
      }),
  );
  vi.mocked(listRules).mockResolvedValue([]);
});

function basePrefill(categoryId: number | null): RulePrefillFromTransaction {
  return {
    name: 'Installment EPP',
    pattern: 'installment',
    direction: 'credit',
    bankFilter: 'Northstar Bank',
    merchantNormalized: 'Installment EPP',
    categoryId,
    entryKind: 'EPP_ADJUSTMENT',
  };
}

async function renderAndResolveLate(prefill: RulePrefillFromTransaction) {
  const { container } = render(
    <RulesView banks={['Northstar Bank']} prefill={prefill} onRulesApplied={() => {}} />,
  );
  await act(async () => {
    resolveCats(CATEGORIES);
  });
  const category = container.querySelector('#rule-category') as HTMLSelectElement;
  const entryKind = container.querySelector('#rule-entry-kind') as HTMLSelectElement;
  await waitFor(() => expect(category.options.length).toBe(2));
  return { category, entryKind };
}

describe('RulesView prefill from a ledger row', () => {
  it('keeps an explicit prefilled category when categories load late', async () => {
    const { category, entryKind } = await renderAndResolveLate(basePrefill(12));
    expect(category.value).toBe('12');
    expect(entryKind.value).toBe('EPP_ADJUSTMENT');
  });

  it('picks the category matching the prefilled type when no category was given', async () => {
    const { category, entryKind } = await renderAndResolveLate(basePrefill(null));
    expect(category.value).toBe('12');
    expect(entryKind.value).toBe('EPP_ADJUSTMENT');
  });
});
