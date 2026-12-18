import { useCallback, useEffect, useState } from 'react';
import { BRAND } from './brand';
import {
  checkHealth,
  getStatementCoverage,
  listStatements,
} from './api/client';
import type { CoverageMatrixResponse, StatementSummary } from './api/types';
import { PledgeLogo } from './components/PledgeLogo';
import {
  Menu,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from './components/ui';
import { useTheme } from './utils/theme';
import { InsightsView, type LedgerDrillOptions } from './views/InsightsView';
import { LedgerView, type RulePrefillFromTransaction } from './views/LedgerView';
import { RulesView } from './views/RulesView';
import { StagingReviewView } from './views/StagingReviewView';
import { type UploadQueueEntry, UploadView } from './views/UploadView';

type ActiveTab = 'insights' | 'upload' | 'staging' | 'ledger' | 'rules';

const VALID_TABS: readonly ActiveTab[] = [
  'insights',
  'upload',
  'staging',
  'ledger',
  'rules',
];

function readUrlState(): { tab: ActiveTab; stmtId: number | null } {
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get('tab') as ActiveTab | null;
  const tab: ActiveTab =
    rawTab && VALID_TABS.includes(rawTab) ? rawTab : 'insights';
  const rawStmt = params.get('stmt');
  const parsedStmt = rawStmt ? Number(rawStmt) : NaN;
  const stmtId = Number.isInteger(parsedStmt) && parsedStmt > 0 ? parsedStmt : null;
  return { tab, stmtId };
}

function writeUrlState(tab: ActiveTab, stmtId: number | null, replace = false) {
  const params = new URLSearchParams(window.location.search);
  params.set('tab', tab);
  if (tab === 'staging' && stmtId !== null) {
    params.set('stmt', String(stmtId));
  } else {
    params.delete('stmt');
  }
  const nextUrl = `${window.location.pathname}?${params.toString()}`;
  if (replace) {
    window.history.replaceState(window.history.state, '', nextUrl);
  } else {
    const prevState =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    window.history.replaceState(
      { ...prevState, scrollY: window.scrollY },
      '',
      window.location.href,
    );
    window.history.pushState({ scrollY: 0 }, '', nextUrl);
  }
}

export function App() {
  const initial = readUrlState();
  const { preference, setPreference } = useTheme();
  const [activeTab, setActiveTabState] = useState<ActiveTab>(initial.tab);
  const [selectedStatementId, setSelectedStatementIdState] = useState<number | null>(
    initial.stmtId,
  );
  const [health, setHealth] = useState<'checking' | 'ok' | 'err'>('checking');
  const [statements, setStatements] = useState<StatementSummary[]>([]);
  const [coverage, setCoverage] = useState<CoverageMatrixResponse | null>(null);

  useEffect(() => {
    document.title = BRAND.fullTitle;
  }, []);

  // Separate refresh tokens so inline Ledger edits never unmount/flash the Ledger table.
  const [insightsRefreshToken, setInsightsRefreshToken] = useState(0);
  const [ledgerRefreshToken, setLedgerRefreshToken] = useState(0);

  // Lifted Upload queue persists across tab switches.
  const [uploadQueue, setUploadQueue] = useState<UploadQueueEntry[]>([]);

  // Lifted unapplied rules reminder survives navigation across tabs.
  const [hasUnappliedRuleChanges, setHasUnappliedRuleChanges] = useState(false);

  // Drill-down filter state when jumping from Insights -> Approved Ledger
  const [ledgerDrill, setLedgerDrill] = useState<LedgerDrillOptions>({});

  // Pre-fill state when jumping from Ledger -> Rules ("+ Rule")
  const [rulePrefill, setRulePrefill] = useState<RulePrefillFromTransaction | null>(null);

  const navigateTab = useCallback(
    (nextTab: ActiveTab, nextStmtId?: number | null) => {
      const resolvedStmt = nextStmtId !== undefined ? nextStmtId : selectedStatementId;
      setActiveTabState(nextTab);
      if (nextStmtId !== undefined) {
        setSelectedStatementIdState(nextStmtId);
      }
      writeUrlState(nextTab, resolvedStmt);
      window.scrollTo(0, 0);
    },
    [selectedStatementId],
  );

  const selectStatement = useCallback(
    (id: number | null) => {
      setSelectedStatementIdState(id);
      if (activeTab === 'staging') {
        writeUrlState('staging', id, true);
      }
    },
    [activeTab],
  );

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const next = readUrlState();
      setActiveTabState(next.tab);
      setSelectedStatementIdState(next.stmtId);
      const savedState =
        event.state && typeof event.state === 'object'
          ? (event.state as { scrollY?: unknown })
          : null;
      const targetY =
        savedState && typeof savedState.scrollY === 'number' ? savedState.scrollY : 0;
      window.requestAnimationFrame(() => {
        window.scrollTo(0, targetY);
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [stmts, cov] = await Promise.all([
        listStatements(),
        getStatementCoverage(),
      ]);
      setStatements(stmts);
      setCoverage(cov);
      setHealth('ok');
      setInsightsRefreshToken((n) => n + 1);
      setLedgerRefreshToken((n) => n + 1);
    } catch {
      setHealth('err');
    }
  }, []);

  useEffect(() => {
    checkHealth()
      .then(() => setHealth('ok'))
      .catch(() => setHealth('err'));
    void refreshAll();
  }, [refreshAll]);

  const pendingCount = statements.filter((s) => s.approval_status === 'PENDING').length;
  const flaggedPendingCount = statements.filter(
    (s) => s.approval_status === 'PENDING' && s.reconciliation_status === 'FLAGGED',
  ).length;
  const bankNames = Array.from(
    new Set(statements.map((s) => s.bank_name).filter((b): b is string => Boolean(b))),
  ).sort();

  function openInStaging(statementId: number) {
    navigateTab('staging', statementId);
  }

  function drillToLedger(opts: LedgerDrillOptions) {
    setLedgerDrill(opts);
    navigateTab('ledger');
  }

  function handleCreateRuleFromTransaction(prefill: RulePrefillFromTransaction) {
    setRulePrefill(prefill);
    navigateTab('rules');
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <PledgeLogo showTagline />

          <nav className="nav-tabs" aria-label="Primary navigation">
            <button
              type="button"
              id="nav-tab-insights"
              className={`nav-tab${activeTab === 'insights' ? ' active' : ''}`}
              aria-current={activeTab === 'insights' ? 'page' : undefined}
              onClick={() => navigateTab('insights')}
            >
              Insights
            </button>
            <button
              type="button"
              id="nav-tab-upload"
              className={`nav-tab${activeTab === 'upload' ? ' active' : ''}`}
              aria-current={activeTab === 'upload' ? 'page' : undefined}
              onClick={() => navigateTab('upload')}
            >
              Upload &amp; Coverage
            </button>
            <button
              type="button"
              id="nav-tab-staging"
              className={`nav-tab${activeTab === 'staging' ? ' active' : ''}`}
              aria-current={activeTab === 'staging' ? 'page' : undefined}
              onClick={() => navigateTab('staging')}
            >
              Staging Review
              {pendingCount > 0 && (
                <span
                  className={`count-pill${flaggedPendingCount > 0 ? ' warn' : ''}`}
                  aria-label={
                    flaggedPendingCount > 0
                      ? `${pendingCount} pending, ${flaggedPendingCount} flagged for review`
                      : `${pendingCount} pending review`
                  }
                  title={
                    flaggedPendingCount > 0
                      ? `${pendingCount} pending (${flaggedPendingCount} with balance discrepancies)`
                      : `${pendingCount} pending approval`
                  }
                >
                  {pendingCount}
                  {flaggedPendingCount > 0 ? '!' : ''}
                </span>
              )}
            </button>
            <button
              type="button"
              id="nav-tab-ledger"
              className={`nav-tab${activeTab === 'ledger' ? ' active' : ''}`}
              aria-current={activeTab === 'ledger' ? 'page' : undefined}
              onClick={() => {
                setLedgerDrill({});
                navigateTab('ledger');
              }}
            >
              Approved Ledger
            </button>
            <button
              type="button"
              id="nav-tab-rules"
              className={`nav-tab${activeTab === 'rules' ? ' active' : ''}`}
              aria-current={activeTab === 'rules' ? 'page' : undefined}
              aria-label={
                hasUnappliedRuleChanges
                  ? 'Rules (unapplied rule changes pending)'
                  : undefined
              }
              title={
                hasUnappliedRuleChanges
                  ? 'Rules — unapplied changes pending'
                  : undefined
              }
              onClick={() => navigateTab('rules')}
            >
              Rules
              {hasUnappliedRuleChanges && (
                <span className="count-pill-dot" aria-hidden="true" />
              )}
            </button>
          </nav>

          <div className="topbar-actions">
            <div
              className="health-chip"
              role="status"
              aria-live="polite"
              title="Local FastAPI backend connection status"
            >
              <span
                className={`health-dot ${
                  health === 'ok' ? 'ok' : health === 'err' ? 'err' : ''
                }`}
              />
              {health === 'ok'
                ? 'Local API Ready'
                : health === 'err'
                  ? 'API Offline'
                  : 'Connecting…'}
            </div>

            <Menu
              triggerId="btn-settings-menu"
              triggerLabel="Settings"
              triggerAriaLabel="Settings and appearance"
              triggerIcon={<SettingsIcon size={14} />}
              align="right"
              items={[
                { type: 'section', id: 'theme-heading', label: 'Appearance' },
                {
                  id: 'theme-system',
                  label: 'Theme: System',
                  icon: <MonitorIcon size={14} />,
                  checked: preference === 'system',
                  onSelect: () => setPreference('system'),
                },
                {
                  id: 'theme-light',
                  label: 'Theme: Light',
                  icon: <SunIcon size={14} />,
                  checked: preference === 'light',
                  onSelect: () => setPreference('light'),
                },
                {
                  id: 'theme-dark',
                  label: 'Theme: Dark',
                  icon: <MoonIcon size={14} />,
                  checked: preference === 'dark',
                  onSelect: () => setPreference('dark'),
                },
              ]}
            />
          </div>
        </div>
      </header>

      {hasUnappliedRuleChanges && activeTab !== 'rules' && (
        <div className="unapplied-banner" role="status">
          <span>
            You have rule changes that have not been applied to past transactions yet.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => navigateTab('rules')}
          >
            Open Rules
          </button>
        </div>
      )}

      <main className="main-container">
        {activeTab === 'insights' && (
          <InsightsView
            statements={statements}
            refreshToken={insightsRefreshToken}
            onDrillToLedger={drillToLedger}
            onNavigateTab={(t) => navigateTab(t)}
          />
        )}

        {activeTab === 'upload' && (
          <UploadView
            coverage={coverage}
            queue={uploadQueue}
            setQueue={setUploadQueue}
            onIngestionComplete={() => void refreshAll()}
            onOpenStatement={openInStaging}
          />
        )}

        {activeTab === 'staging' && (
          <StagingReviewView
            statements={statements}
            selectedStatementId={selectedStatementId}
            onSelectStatement={selectStatement}
            onDataChanged={() => void refreshAll()}
            onOpenLedger={() => {
              setLedgerDrill({});
              navigateTab('ledger');
            }}
          />
        )}

        {activeTab === 'ledger' && (
          <LedgerView
            banks={bankNames}
            refreshToken={ledgerRefreshToken}
            initialCategoryId={ledgerDrill.categoryId ?? null}
            initialUncategorizedOnly={Boolean(ledgerDrill.uncategorizedOnly)}
            initialBank={ledgerDrill.bankName ?? ''}
            initialSearch={ledgerDrill.search ?? ''}
            initialDateFrom={ledgerDrill.dateFrom ?? ''}
            initialDateTo={ledgerDrill.dateTo ?? ''}
            onLedgerMutated={() => setInsightsRefreshToken((n) => n + 1)}
            onCreateRuleFromTransaction={handleCreateRuleFromTransaction}
          />
        )}

        {activeTab === 'rules' && (
          <RulesView
            banks={bankNames}
            prefill={rulePrefill}
            hasUnappliedChanges={hasUnappliedRuleChanges}
            onUnappliedChangesChange={setHasUnappliedRuleChanges}
            onPrefillConsumed={() => setRulePrefill(null)}
            onRulesApplied={() => void refreshAll()}
          />
        )}
      </main>
    </div>
  );
}

export default App;
