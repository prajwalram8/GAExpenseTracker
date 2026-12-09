import { useCallback, useEffect, useState } from 'react';
import {
  checkHealth,
  getStatementCoverage,
  listStatements,
} from './api/client';
import type { CoverageMatrixResponse, StatementSummary } from './api/types';
import { LedgerView } from './views/LedgerView';
import { StagingReviewView } from './views/StagingReviewView';
import { UploadView } from './views/UploadView';

type ActiveTab = 'upload' | 'staging' | 'ledger';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('upload');
  const [health, setHealth] = useState<'checking' | 'ok' | 'err'>('checking');
  const [statements, setStatements] = useState<StatementSummary[]>([]);
  const [coverage, setCoverage] = useState<CoverageMatrixResponse | null>(null);
  const [selectedStatementId, setSelectedStatementId] = useState<number | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const refreshAll = useCallback(async () => {
    try {
      const [stmts, cov] = await Promise.all([
        listStatements(),
        getStatementCoverage(),
      ]);
      setStatements(stmts);
      setCoverage(cov);
      setRefreshToken((n) => n + 1);
    } catch {
      // Health indicator surfaces connectivity issues cleanly.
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
    setSelectedStatementId(statementId);
    setActiveTab('staging');
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark">LedgerGate</span>
            <span className="brand-subtitle">Local-First Statement Ingestion</span>
          </div>

          <nav className="nav-tabs" aria-label="Primary navigation">
            <button
              type="button"
              id="nav-tab-upload"
              className={`nav-tab${activeTab === 'upload' ? ' active' : ''}`}
              onClick={() => setActiveTab('upload')}
            >
              Upload &amp; Coverage
            </button>
            <button
              type="button"
              id="nav-tab-staging"
              className={`nav-tab${activeTab === 'staging' ? ' active' : ''}`}
              onClick={() => setActiveTab('staging')}
            >
              Staging Review
              {pendingCount > 0 && (
                <span className={`count-pill${flaggedPendingCount > 0 ? ' warn' : ''}`}>
                  {pendingCount}
                </span>
              )}
            </button>
            <button
              type="button"
              id="nav-tab-ledger"
              className={`nav-tab${activeTab === 'ledger' ? ' active' : ''}`}
              onClick={() => setActiveTab('ledger')}
            >
              Approved Ledger
            </button>
          </nav>

          <div className="health-chip" title="Local FastAPI backend status">
            <span className={`health-dot ${health === 'ok' ? 'ok' : health === 'err' ? 'err' : ''}`} />
            {health === 'ok'
              ? 'Local API Ready'
              : health === 'err'
                ? 'API Offline'
                : 'Connecting…'}
          </div>
        </div>
      </header>

      <main className="main-container">
        {activeTab === 'upload' && (
          <UploadView
            coverage={coverage}
            onIngestionComplete={() => void refreshAll()}
            onOpenStatement={openInStaging}
          />
        )}

        {activeTab === 'staging' && (
          <StagingReviewView
            statements={statements}
            selectedStatementId={selectedStatementId}
            onSelectStatement={setSelectedStatementId}
            onDataChanged={() => void refreshAll()}
          />
        )}

        {activeTab === 'ledger' && (
          <LedgerView banks={bankNames} refreshToken={refreshToken} />
        )}
      </main>
    </div>
  );
}

export default App;
