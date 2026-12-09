import { useRef, useState } from 'react';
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

interface QueueEntry {
  id: string;
  file: File;
  status: 'UPLOADING' | BatchUploadStatus;
  message: string;
  statement: StatementSummary | null;
}

interface UploadViewProps {
  coverage: CoverageMatrixResponse | null;
  onIngestionComplete: () => void;
  onOpenStatement: (statementId: number) => void;
}

export function UploadView({
  coverage,
  onIngestionComplete,
  onOpenStatement,
}: UploadViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  // Passwords live strictly in transient React state and are cleared immediately after each retry.
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [retryingId, setRetryingId] = useState<string | null>(null);

  async function ingestFiles(selected: File[]) {
    const pdfs = selected.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length === 0) return;

    const batchId = Date.now();
    const initialEntries: QueueEntry[] = pdfs.map((file, idx) => ({
      id: `${batchId}-${idx}-${file.name}`,
      file,
      status: 'UPLOADING',
      message: 'Running 6-stage deterministic parser…',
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
      const msg =
        err instanceof Error ? err.message : 'Batch upload failed unexpectedly.';
      setQueue((prev) =>
        prev.map((entry) =>
          initialEntries.some((e) => e.id === entry.id)
            ? { ...entry, status: 'PARSE_ERROR', message: msg }
            : entry,
        ),
      );
    }
  }

  async function handleUnlockRetry(entry: QueueEntry) {
    const pw = passwords[entry.id] ?? '';
    if (!pw) return;
    setRetryingId(entry.id);

    try {
      const detail = await uploadStatement(entry.file, pw);
      // Clear password from memory immediately after unlock.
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
                message: `Unlocked in memory & staged ${detail.transactions.length} transactions (${detail.statement.reconciliation_status}).`,
                statement: detail.statement,
              }
            : item,
        ),
      );
      onIngestionComplete();
    } catch (err) {
      // Clear failed password immediately as well.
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
                  message: err instanceof Error ? err.message : 'Unlock failed.',
                }
              : item,
          ),
        );
      }
    } finally {
      setRetryingId(null);
    }
  }

  function renderStatusBadge(entry: QueueEntry) {
    if (entry.status === 'UPLOADING') {
      return <span className="badge badge-neutral">Parsing…</span>;
    }
    if (entry.status === 'STAGED') {
      return entry.statement?.reconciliation_status === 'FLAGGED' ? (
        <span className="badge badge-flag">Staged · Flagged</span>
      ) : (
        <span className="badge badge-pass">Staged · Passed</span>
      );
    }
    if (entry.status === 'PASSWORD_REQUIRED' || entry.status === 'INVALID_PASSWORD') {
      return <span className="badge badge-flag">Password Required</span>;
    }
    if (entry.status === 'DUPLICATE') {
      return <span className="badge badge-neutral">Duplicate</span>;
    }
    return <span className="badge badge-err">Error</span>;
  }

  return (
    <div className="stack-gap">
      <div className="page-header">
        <div>
          <h1 className="page-title">Upload Bank Statements</h1>
          <p className="page-lead">
            Drop one or more digital PDF statements. Every statement lands in staging
            first and never auto-commits to your approved ledger.
          </p>
        </div>
        {queue.length > 0 && (
          <button
            type="button"
            id="btn-clear-queue"
            className="btn btn-sm"
            onClick={() => {
              setQueue([]);
              setPasswords({});
            }}
          >
            Clear Queue
          </button>
        )}
      </div>

      <section className="surface surface-pad">
        <div
          id="pdf-dropzone"
          className={`dropzone${dragging ? ' dragging' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = Array.from(e.dataTransfer.files);
            void ingestFiles(dropped);
          }}
        >
          <p className="dropzone-title">Drop PDF statements here, or click to browse</p>
          <p className="dropzone-hint">
            Supports single or multi-file batch upload (CBD, ENBD, FAB, Mashreq &amp;
            generic layouts). Encrypted PDFs prompt for an in-memory password.
          </p>
          <button type="button" id="btn-choose-pdfs" className="btn btn-primary">
            Select PDF Files
          </button>
          <input
            ref={inputRef}
            id="input-pdf-files"
            type="file"
            accept="application/pdf,.pdf"
            multiple
            hidden
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = '';
              void ingestFiles(selected);
            }}
          />
        </div>

        {queue.length > 0 && (
          <div className="queue-list" aria-label="Upload results queue">
            {queue.map((entry) => {
              const needsPassword =
                entry.status === 'PASSWORD_REQUIRED' ||
                entry.status === 'INVALID_PASSWORD';
              return (
                <div key={entry.id} className="queue-item">
                  <div className="queue-item-main">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="queue-filename">{entry.file.name}</span>
                      {renderStatusBadge(entry)}
                    </div>
                    <span className="queue-msg">{entry.message}</span>
                  </div>

                  <div className="queue-actions">
                    {needsPassword && (
                      <form
                        style={{ display: 'flex', gap: 6, alignItems: 'center' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleUnlockRetry(entry);
                        }}
                      >
                        <input
                          id={`pw-input-${entry.id}`}
                          type="password"
                          autoComplete="off"
                          placeholder="PDF password (in-memory only)"
                          className="input input-sm"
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
                          id={`pw-submit-${entry.id}`}
                          className="btn btn-primary btn-sm"
                          disabled={
                            retryingId === entry.id || !(passwords[entry.id] ?? '').trim()
                          }
                        >
                          {retryingId === entry.id ? 'Unlocking…' : 'Unlock & Stage'}
                        </button>
                      </form>
                    )}

                    {entry.status === 'STAGED' && entry.statement && (
                      <button
                        type="button"
                        id={`open-staged-${entry.statement.id}`}
                        className="btn btn-sm"
                        onClick={() => onOpenStatement(entry.statement!.id)}
                      >
                        Review in Staging →
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <CoverageMatrix matrix={coverage} onSelectStatement={onOpenStatement} />
    </div>
  );
}
