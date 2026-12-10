import { type Dispatch, type SetStateAction, useRef, useState } from 'react';
import {
  ApiClientError,
  uploadStatement,
  uploadStatementsBatch,
} from '../api/client';
import type {
  BatchUploadStatus,
  CoverageMatrixResponse,
  StatementSummary,
} from '../api/types';
import { CoverageMatrix } from '../components/CoverageMatrix';
import { getErrorMessage } from '../utils/format';

export interface UploadQueueEntry {
  id: string;
  file: File;
  status: 'UPLOADING' | BatchUploadStatus;
  message: string;
  statement: StatementSummary | null;
}

interface UploadViewProps {
  coverage: CoverageMatrixResponse | null;
  queue: UploadQueueEntry[];
  setQueue: Dispatch<SetStateAction<UploadQueueEntry[]>>;
  onIngestionComplete: () => void;
  onOpenStatement: (statementId: number) => void;
}

export function UploadView({
  coverage,
  queue,
  setQueue,
  onIngestionComplete,
  onOpenStatement,
}: UploadViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  // Passwords live strictly in transient React state and are cleared immediately after each retry.
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [batchPassword, setBatchPassword] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [batchUnlocking, setBatchUnlocking] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);

  async function ingestFiles(selected: File[]) {
    if (selected.length === 0) return;
    const pdfs = selected.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
    const skipped = selected.length - pdfs.length;

    if (skipped > 0 && pdfs.length === 0) {
      setDropNotice(
        `Ignored ${skipped} unsupported file${skipped === 1 ? '' : 's'}. Only digital PDF bank statements (.pdf) are supported.`,
      );
      return;
    }
    setDropNotice(
      skipped > 0
        ? `Skipped ${skipped} non-PDF file${skipped === 1 ? '' : 's'} and queued ${pdfs.length} PDF${pdfs.length === 1 ? '' : 's'}.`
        : null,
    );

    const batchId = Date.now();
    const initialEntries: UploadQueueEntry[] = pdfs.map((file, idx) => ({
      id: `${batchId}-${idx}-${file.name}`,
      file,
      status: 'UPLOADING',
      message: 'Parsing and checking statement totals…',
      statement: null,
    }));

    setQueue((prev) => [...initialEntries, ...prev]);

    try {
      const response = await uploadStatementsBatch(pdfs);
      setQueue((prev) =>
        prev.map((entry) => {
          const matchIdx = initialEntries.findIndex((e) => e.id === entry.id);
          if (matchIdx === -1) return entry;
          const res = response.results[matchIdx];
          if (!res) return entry;
          return {
            ...entry,
            status: res.status,
            message: res.message,
            statement: res.statement,
          };
        }),
      );
      if (response.staged_count > 0) {
        onIngestionComplete();
      }
    } catch (err) {
      const msg = getErrorMessage(err, 'Batch upload failed unexpectedly.');
      setQueue((prev) =>
        prev.map((entry) =>
          initialEntries.some((e) => e.id === entry.id)
            ? { ...entry, status: 'PARSE_ERROR', message: msg }
            : entry,
        ),
      );
    }
  }

  async function handleUnlockRetry(entry: UploadQueueEntry, overridePassword?: string) {
    const pw = overridePassword ?? passwords[entry.id] ?? '';
    if (!pw) return;
    setRetryingId(entry.id);

    try {
      const detail = await uploadStatement(entry.file, pw);
      setPasswords((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });
      setQueue((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                status: 'STAGED',
                message: `Unlocked in memory & staged ${detail.transactions.length} transactions (${detail.statement.reconciliation_status === 'PASSED' ? 'Reconciled' : 'Needs Review'}).`,
                statement: detail.statement,
              }
            : item,
        ),
      );
      onIngestionComplete();
    } catch (err) {
      setPasswords((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });
      if (err instanceof ApiClientError) {
        const mappedStatus: BatchUploadStatus =
          err.errorCode === 'INVALID_PASSWORD'
            ? 'INVALID_PASSWORD'
            : err.errorCode === 'PASSWORD_REQUIRED'
              ? 'PASSWORD_REQUIRED'
              : err.errorCode === 'DUPLICATE_STATEMENT'
                ? 'DUPLICATE'
                : err.errorCode === 'SCANNED_PDF_NOT_SUPPORTED'
                  ? 'SCANNED_PDF_NOT_SUPPORTED'
                  : 'PARSE_ERROR';
        setQueue((prev) =>
          prev.map((item) =>
            item.id === entry.id
              ? { ...item, status: mappedStatus, message: err.message }
              : item,
          ),
        );
      } else {
        setQueue((prev) =>
          prev.map((item) =>
            item.id === entry.id
              ? {
                  ...item,
                  status: 'PARSE_ERROR',
                  message: getErrorMessage(err, 'Unlock failed.'),
                }
              : item,
          ),
        );
      }
    } finally {
      setRetryingId(null);
    }
  }

  const lockedEntries = queue.filter(
    (q) => q.status === 'PASSWORD_REQUIRED' || q.status === 'INVALID_PASSWORD',
  );
  const completedCount = queue.filter(
    (q) =>
      q.status === 'STAGED' ||
      q.status === 'DUPLICATE' ||
      q.status === 'PARSE_ERROR' ||
      q.status === 'SCANNED_PDF_NOT_SUPPORTED',
  ).length;

  async function handleUnlockAllLocked(e: React.FormEvent) {
    e.preventDefault();
    const pw = batchPassword;
    if (!pw || lockedEntries.length === 0) return;
    setBatchUnlocking(true);
    setBatchPassword('');
    try {
      for (const entry of lockedEntries) {
        await handleUnlockRetry(entry, pw);
      }
    } finally {
      setBatchUnlocking(false);
    }
  }

  function renderStatusBadge(entry: UploadQueueEntry) {
    if (entry.status === 'UPLOADING') {
      return <span className="badge badge-neutral">Parsing…</span>;
    }
    if (entry.status === 'STAGED') {
      const flagged = entry.statement?.reconciliation_status === 'FLAGGED';
      return (
        <span className={`badge ${flagged ? 'badge-flag' : 'badge-pass'}`}>
          {flagged ? 'Staged · Needs Review' : 'Staged · Reconciled'}
        </span>
      );
    }
    if (entry.status === 'INVALID_PASSWORD') {
      return <span className="badge badge-err">Wrong Password</span>;
    }
    if (entry.status === 'PASSWORD_REQUIRED') {
      return <span className="badge badge-flag">Password Required</span>;
    }
    if (entry.status === 'DUPLICATE') {
      return <span className="badge badge-neutral">Already Uploaded</span>;
    }
    return <span className="badge badge-err">{entry.status.replace(/_/g, ' ')}</span>;
  }

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Upload Bank Statements</h1>
          <p className="page-lead">
            Drop one or more digital PDF statements. Every file is verified against
            printed balances in Staging Review before entering your ledger.
          </p>
        </div>
      </div>

      <div className="surface surface-pad">
        {dropNotice && (
          <div className="info-banner" role="alert">
            {dropNotice}
          </div>
        )}

        <div
          id="pdf-dropzone"
          className={`dropzone${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = Array.from(e.dataTransfer.files);
            void ingestFiles(dropped);
          }}
        >
          <input
            ref={inputRef}
            id="pdf-file-input"
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            aria-label="Choose PDF statement files"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void ingestFiles(files);
            }}
          />
          <div className="dropzone-title">Drop PDF statements here</div>
          <div className="dropzone-sub">
            Supports single or batch upload (CBD, ENBD, FAB, Mashreq &amp; generic
            digital PDFs). Encrypted PDFs unlock strictly in memory — passwords are
            never saved.
          </div>
          <button
            type="button"
            id="btn-choose-pdfs"
            className="btn btn-primary"
            onClick={() => inputRef.current?.click()}
          >
            Select PDF Files
          </button>
        </div>

        {queue.length > 0 && (
          <div style={{ marginTop: 20 }} aria-live="polite">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                marginBottom: 8,
              }}
            >
              <div className="section-title" style={{ margin: 0 }}>
                Upload Queue ({queue.length})
              </div>
              {completedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setQueue((prev) =>
                      prev.filter(
                        (q) =>
                          q.status === 'UPLOADING' ||
                          q.status === 'PASSWORD_REQUIRED' ||
                          q.status === 'INVALID_PASSWORD',
                      ),
                    )
                  }
                >
                  Clear Completed ({completedCount})
                </button>
              )}
            </div>

            {lockedEntries.length >= 2 && (
              <form
                onSubmit={(e) => void handleUnlockAllLocked(e)}
                className="info-banner"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <label htmlFor="batch-unlock-password" style={{ fontWeight: 600 }}>
                  {lockedEntries.length} locked PDFs — apply shared password (in-memory only):
                </label>
                <input
                  id="batch-unlock-password"
                  type="password"
                  className="input input-sm mono"
                  placeholder="Shared PDF password"
                  autoComplete="off"
                  value={batchPassword}
                  onChange={(e) => setBatchPassword(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={batchUnlocking || !batchPassword}
                >
                  {batchUnlocking ? 'Unlocking…' : `Unlock All (${lockedEntries.length})`}
                </button>
              </form>
            )}

            <div className="queue-list">
              {queue.map((entry) => {
                const needsPassword =
                  entry.status === 'PASSWORD_REQUIRED' ||
                  entry.status === 'INVALID_PASSWORD';
                return (
                  <div key={entry.id} className="queue-item">
                    <div className="queue-item-header">
                      <span className="queue-filename mono">{entry.file.name}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {renderStatusBadge(entry)}
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`Remove ${entry.file.name} from upload queue`}
                          onClick={() =>
                            setQueue((prev) => prev.filter((q) => q.id !== entry.id))
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                    <div className="queue-message">{entry.message}</div>

                    {needsPassword && (
                      <form
                        className="password-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleUnlockRetry(entry);
                        }}
                      >
                        <label htmlFor={`pw-${entry.id}`} className="sr-only">
                          Password for {entry.file.name}
                        </label>
                        <input
                          id={`pw-${entry.id}`}
                          type="password"
                          className="input input-sm mono"
                          placeholder="Enter PDF password (in-memory only)"
                          autoComplete="off"
                          value={passwords[entry.id] ?? ''}
                          onChange={(e) =>
                            setPasswords((prev) => ({
                              ...prev,
                              [entry.id]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="submit"
                          className="btn btn-sm btn-primary"
                          disabled={retryingId === entry.id || !passwords[entry.id]}
                        >
                          {retryingId === entry.id ? 'Unlocking…' : 'Unlock & Stage'}
                        </button>
                      </form>
                    )}

                    {entry.status === 'STAGED' && entry.statement && (
                      <div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenStatement(entry.statement!.id)}
                        >
                          Review in Staging &rarr;
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <CoverageMatrix coverage={coverage} onSelectStatement={onOpenStatement} />
    </div>
  );
}
