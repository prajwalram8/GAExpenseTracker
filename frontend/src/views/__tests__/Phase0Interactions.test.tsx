import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CategorizationRule,
  CategoryItem,
  CoverageMatrixResponse,
  LedgerListResponse,
  LedgerTransaction,
} from '../../api/types';
import {
  checkHealth,
  getStatementCoverage,
  listCategories,
  listLedgerTransactions,
  listRules,
  listStatements,
  patchRule,
} from '../../api/client';
import { App } from '../../App';
import { LedgerView } from '../LedgerView';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    checkHealth: vi.fn(),
    listStatements: vi.fn(),
    getStatementCoverage: vi.fn(),
    listCategories: vi.fn(),
    listLedgerTransactions: vi.fn(),
    listRules: vi.fn(),
    patchRule: vi.fn(),
  };
});

const CATEGORY: CategoryItem = {
  id: 3,
  slug: 'groceries',
  name: 'Groceries',
  default_entry_kind: 'EXPENSE',
  color_hex: '#16a34a',
  is_spend: true,
  is_system: true,
  transaction_count: 1,
};

const TXN: LedgerTransaction = {
  id: 501,
  staging_transaction_id: 901,
  statement_id: 7,
  bank_name: 'Northstar Bank',
  account_number_masked: '****4821',
  statement_type: 'credit_card',
  currency: 'AED',
  transaction_date: '2026-11-04',
  post_date: '2026-11-05',
  description: 'CARREFOUR HYPERMARKET',
  reference: null,
  debit: '890.00',
  credit: '0.00',
  signed_amount: '-890.00',
  running_balance: null,
  debit_minor: 89000,
  credit_minor: 0,
  signed_amount_minor: -89000,
  page_number: 1,
  source_row_index: 2,
  raw_text_line: '04/11 05/11 CARREFOUR HYPERMARKET 890.00',
  category_id: 3,
  category_slug: 'groceries',
  category_name: 'Groceries',
  category_color: '#16a34a',
  entry_kind: 'EXPENSE',
  merchant_normalized: null,
  matched_rule_id: null,
  is_manual_override: false,
  approved_at: '2026-12-01T00:00:00Z',
};

function ledgerResponse(items: LedgerTransaction[]): LedgerListResponse {
  return {
    items,
    total_count: items.length,
    total_debits: '890.00',
    total_credits: '0.00',
    net_amount: '-890.00',
    real_spend: '890.00',
    card_payments: '0.00',
    refunds_credits: '0.00',
  };
}

const RULE: CategorizationRule = {
  id: 101,
  name: 'Gym Membership',
  priority: 50,
  match_field: 'description',
  match_type: 'contains',
  pattern: 'fitness first',
  direction: 'debit',
  bank_filter: null,
  category_id: 3,
  category_name: 'Groceries',
  category_slug: 'groceries',
  category_color: '#16a34a',
  entry_kind: 'EXPENSE',
  merchant_normalized: 'Fitness First',
  is_active: true,
  created_at: '2026-11-01T00:00:00Z',
};

const EMPTY_COVERAGE: CoverageMatrixResponse = { banks: [], months: [], cells: [] };

beforeEach(() => {
  vi.mocked(checkHealth).mockResolvedValue({ status: 'ok', phase: 'test' });
  vi.mocked(listStatements).mockResolvedValue([]);
  vi.mocked(getStatementCoverage).mockResolvedValue(EMPTY_COVERAGE);
  vi.mocked(listCategories).mockResolvedValue([CATEGORY]);
  vi.mocked(listLedgerTransactions).mockResolvedValue(ledgerResponse([TXN]));
  vi.mocked(listRules).mockResolvedValue([RULE]);
  vi.mocked(patchRule).mockResolvedValue({ ...RULE, is_active: false });
});

describe('Ledger inline category editor', () => {
  it('closes on Escape and returns focus to the category button', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <LedgerView
        banks={['Northstar Bank']}
        refreshToken={0}
        onLedgerMutated={() => {}}
        onCreateRuleFromTransaction={() => {}}
      />,
    );

    const pill = await waitFor(() => {
      const el = container.querySelector('.category-pill-btn');
      expect(el).not.toBeNull();
      return el as HTMLButtonElement;
    });
    await user.click(pill);
    expect(container.querySelector('.inline-editor-box')).not.toBeNull();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(container.querySelector('.inline-editor-box')).toBeNull();
      const reopenedPill = container.querySelector('.category-pill-btn');
      expect(reopenedPill).not.toBeNull();
      expect(document.activeElement).toBe(reopenedPill);
    });
  });
});

describe('Unapplied rule changes reminder', () => {
  it('survives switching away from Rules and back', async () => {
    window.history.replaceState({}, '', '/?tab=rules');
    const user = userEvent.setup();
    const { container } = render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Pause' }));

    await waitFor(() =>
      expect(container.querySelector('#nav-tab-rules .count-pill-dot')).not.toBeNull(),
    );

    await user.click(container.querySelector('#nav-tab-ledger') as HTMLButtonElement);
    const banner = await waitFor(() => {
      const el = container.querySelector('.unapplied-banner');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(banner).toHaveTextContent(
      'You have rule changes that have not been applied to past transactions yet.',
    );

    await user.click(screen.getByRole('button', { name: 'Open Rules' }));
    await waitFor(() => {
      expect(container.querySelector('.unapplied-banner')).toBeNull();
      expect(container.querySelector('#nav-tab-rules .count-pill-dot')).not.toBeNull();
      expect(container.querySelector('#btn-reapply-rules')).toHaveTextContent(
        'Re-Apply Rules to Ledger •',
      );
    });
  });
});
