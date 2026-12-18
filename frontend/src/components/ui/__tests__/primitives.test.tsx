import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { BRAND } from '../../../brand';
import {
  checkHealth,
  getInsightsDashboard,
  getStatementCoverage,
  listStatements,
} from '../../../api/client';
import type { CoverageMatrixResponse, DashboardInsights } from '../../../api/types';
import { App } from '../../../App';
import { PledgeLogo } from '../../PledgeLogo';
import {
  Banner,
  Button,
  Dialog,
  Field,
  Menu,
  Money,
  Select,
  Sheet,
  StatusBadge,
} from '../index';

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/client')>();
  return {
    ...actual,
    checkHealth: vi.fn(),
    listStatements: vi.fn(),
    getStatementCoverage: vi.fn(),
    getInsightsDashboard: vi.fn(),
  };
});

const EMPTY_COVERAGE: CoverageMatrixResponse = { banks: [], months: [], cells: [] };
const EMPTY_DASHBOARD: DashboardInsights = {
  kpis: {
    currency: 'AED',
    net_spend: '0.00',
    gross_spend: '0.00',
    total_refunds: '0.00',
    total_fees_interest: '0.00',
    total_cashback: '0.00',
    total_card_payments: '0.00',
    transaction_count: 0,
    spend_transaction_count: 0,
    uncategorized_count: 0,
  },
  comparisons: {
    latest_month: null,
    latest_month_spend: '0.00',
    previous_month: null,
    previous_month_spend: null,
    mom_delta_amount: null,
    mom_delta_pct: null,
    three_month_avg_spend: null,
    vs_three_month_avg_amount: null,
    vs_three_month_avg_pct: null,
    months_in_average: 0,
    top_mover: null,
  },
  available_currencies: ['AED'],
  available_banks: [],
  monthly_trend: [],
  category_breakdown: [],
  top_merchants: [],
  bank_comparison: [],
  recurring_charges: [],
  outliers: [],
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(checkHealth).mockResolvedValue({ status: 'ok', phase: '3' });
  vi.mocked(listStatements).mockResolvedValue([]);
  vi.mocked(getStatementCoverage).mockResolvedValue(EMPTY_COVERAGE);
  vi.mocked(getInsightsDashboard).mockResolvedValue(EMPTY_DASHBOARD);
});

describe('PLEDGE branding and core primitives', () => {
  it('renders PledgeLogo with BRAND constant and SVG mark', () => {
    render(<PledgeLogo showTagline />);
    expect(screen.getByText(BRAND.name)).toBeInTheDocument();
    expect(screen.getByText(BRAND.tagline)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: BRAND.name })).toBeInTheDocument();
  });

  it('Button loading state sets aria-busy and suppresses clicks', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Saving
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Saving' });
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn).toBeDisabled();
    await user.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('Field and Select wire aria-invalid and role="alert" error messages', () => {
    render(
      <div>
        <Field id="merchant-input" label="Merchant" error="Merchant name is required" />
        <Select id="card-select" label="Card" error="Pick a card">
          <option value="">Select…</option>
        </Select>
      </div>,
    );
    const input = screen.getByLabelText('Merchant');
    const select = screen.getByLabelText('Card');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    const alerts = screen.getAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toEqual([
      'Merchant name is required',
      'Pick a card',
    ]);
  });

  it('Money formats BigInt minor units without floats and styles inflows vs normal spend', () => {
    const { container } = render(
      <div>
        <Money amountMinor={824050n} currency="AED" />
        <Money amountMinor={150000} currency="AED" kind="inflow" />
      </div>,
    );
    const spans = container.querySelectorAll('.ui-money');
    expect(spans[0]).toHaveTextContent('8,240.50 AED');
    expect(spans[0]).not.toHaveClass('ui-money-inflow');
    expect(spans[0]).not.toHaveClass('amount-debit');

    expect(spans[1]).toHaveTextContent('+1,500.00 AED');
    expect(spans[1]).toHaveClass('ui-money-inflow');
  });

  it('StatusBadge and Banner render non-color icons and semantic ARIA roles', () => {
    const { container } = render(
      <div>
        <StatusBadge variant="verified">Balanced</StatusBadge>
        <Banner variant="error" title="Could not read file">
          Try unlocking the PDF first.
        </Banner>
      </div>,
    );
    expect(screen.getByText('Balanced')).toBeInTheDocument();
    expect(container.querySelector('.ui-status-verified svg')).not.toBeNull();
    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent('Could not read file');
    expect(banner.querySelector('svg')).not.toBeNull();
  });
});

describe('Menu, Dialog, and Sheet keyboard accessibility', () => {
  it('Menu navigates with Arrow keys, selects on Enter, and returns focus on Escape', async () => {
    const user = userEvent.setup();
    const onSelectAlpha = vi.fn();
    const onSelectBeta = vi.fn();

    render(
      <Menu
        triggerId="test-menu-trigger"
        triggerLabel="Actions"
        items={[
          { id: 'a', label: 'Alpha', onSelect: onSelectAlpha },
          { id: 'b', label: 'Beta', onSelect: onSelectBeta },
        ]}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Actions' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');

    expect(screen.getByRole('menu')).toBeInTheDocument();
    const first = screen.getByRole('menuitem', { name: 'Alpha' });
    expect(document.activeElement).toBe(first);

    await user.keyboard('{ArrowDown}');
    const second = screen.getByRole('menuitem', { name: 'Beta' });
    expect(document.activeElement).toBe(second);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);

    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    expect(onSelectAlpha).toHaveBeenCalledTimes(1);
  });

  it('Dialog and Sheet trap focus, close on Escape, and restore focus to trigger', async () => {
    const user = userEvent.setup();

    function OverlayHarness() {
      const [dialogOpen, setDialogOpen] = useState(false);
      const [sheetOpen, setSheetOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setDialogOpen(true)}>
            Open Dialog
          </button>
          <button type="button" onClick={() => setSheetOpen(true)}>
            Open Sheet
          </button>

          <Dialog
            open={dialogOpen}
            onClose={() => setDialogOpen(false)}
            title="Confirm Deletion"
          >
            <button type="button">Keep Statement</button>
            <button type="button">Delete Forever</button>
          </Dialog>

          <Sheet
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            title="Transaction Details"
          >
            <button type="button">Change Category</button>
          </Sheet>
        </div>
      );
    }

    render(<OverlayHarness />);

    const dialogOpener = screen.getByRole('button', { name: 'Open Dialog' });
    await user.click(dialogOpener);
    expect(screen.getByRole('dialog', { name: 'Confirm Deletion' })).toBeInTheDocument();

    const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
    const keepBtn = screen.getByRole('button', { name: 'Keep Statement' });
    const deleteBtn = screen.getByRole('button', { name: 'Delete Forever' });
    expect(document.activeElement).toBe(closeBtn);

    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(keepBtn);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(deleteBtn);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(closeBtn);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(dialogOpener);

    const sheetOpener = screen.getByRole('button', { name: 'Open Sheet' });
    await user.click(sheetOpener);
    expect(screen.getByRole('dialog', { name: 'Transaction Details' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(sheetOpener);
  });

  it('App settings menu switches document theme to dark and persists preference', async () => {
    window.history.replaceState({}, '', '/?tab=insights');
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByText(BRAND.name)).toBeInTheDocument();
    const settingsBtn = screen.getByRole('button', { name: 'Settings and appearance' });
    await user.click(settingsBtn);

    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Theme: Dark' }));

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(window.localStorage.getItem('pledge-theme')).toBe('dark');
    });
  });
});
