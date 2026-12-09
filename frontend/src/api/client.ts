import type {
  ApiErrorBody,
  ApproveStatementResponse,
  BatchUploadResponse,
  CoverageMatrixResponse,
  LedgerListResponse,
  StagingPatchPayload,
  StagingPatchResponse,
  StatementDetail,
  StatementSummary,
} from './types';

export class ApiClientError extends Error {
  status: number;
  errorCode: string;
  details?: Record<string, unknown> | null;

  constructor(
    status: number,
    errorCode: string,
    message: string,
    details?: Record<string, unknown> | null,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.errorCode = errorCode;
    this.details = details;
  }
}

async function parseResponse<T>(resp: Response): Promise<T> {
  if (resp.status === 204) {
    return undefined as T;
  }
  const text = await resp.text();
  const data = text ? JSON.parse(text) : null;

  if (!resp.ok) {
    const err = data as ApiErrorBody | { detail?: string } | null;
    if (err && 'error_code' in err && err.error_code) {
      throw new ApiClientError(resp.status, err.error_code, err.message, err.details);
    }
    const detail =
      err && 'detail' in err && typeof err.detail === 'string'
        ? err.detail
        : `Request failed with status ${resp.status}`;
    throw new ApiClientError(resp.status, 'HTTP_ERROR', detail);
  }

  return data as T;
}

export async function checkHealth(): Promise<{ status: string; phase: string }> {
  const resp = await fetch('/api/health');
  return parseResponse(resp);
}

export async function uploadStatement(
  file: File,
  password?: string,
): Promise<StatementDetail> {
  const form = new FormData();
  form.append('file', file);
  if (password) {
    form.append('password', password);
  }
  const resp = await fetch('/api/statements/upload', {
    method: 'POST',
    body: form,
  });
  return parseResponse<StatementDetail>(resp);
}

export async function uploadStatementsBatch(
  files: File[],
  passwords?: Record<string, string>,
): Promise<BatchUploadResponse> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  if (passwords && Object.keys(passwords).length > 0) {
    form.append('passwords_json', JSON.stringify(passwords));
  }
  const resp = await fetch('/api/statements/upload-batch', {
    method: 'POST',
    body: form,
  });
  return parseResponse<BatchUploadResponse>(resp);
}

export async function listStatements(params?: {
  bank_name?: string;
  reconciliation_status?: string;
  approval_status?: string;
}): Promise<StatementSummary[]> {
  const query = new URLSearchParams();
  if (params?.bank_name) query.set('bank_name', params.bank_name);
  if (params?.reconciliation_status)
    query.set('reconciliation_status', params.reconciliation_status);
  if (params?.approval_status) query.set('approval_status', params.approval_status);
  const qs = query.toString();
  const resp = await fetch(`/api/statements${qs ? `?${qs}` : ''}`);
  return parseResponse<StatementSummary[]>(resp);
}

export async function getStatementCoverage(): Promise<CoverageMatrixResponse> {
  const resp = await fetch('/api/statements/coverage');
  return parseResponse<CoverageMatrixResponse>(resp);
}

export async function getStatementDetail(
  statementId: number,
): Promise<StatementDetail> {
  const resp = await fetch(`/api/statements/${statementId}`);
  return parseResponse<StatementDetail>(resp);
}

export async function patchStagingTransaction(
  stagingId: number,
  payload: StagingPatchPayload,
): Promise<StagingPatchResponse> {
  const resp = await fetch(`/api/staging/${stagingId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<StagingPatchResponse>(resp);
}

export async function approveStatement(
  statementId: number,
  payload: { override_flagged: boolean; approval_note?: string },
): Promise<ApproveStatementResponse> {
  const resp = await fetch(`/api/statements/${statementId}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<ApproveStatementResponse>(resp);
}

export async function deleteStatement(statementId: number): Promise<void> {
  const resp = await fetch(`/api/statements/${statementId}`, {
    method: 'DELETE',
  });
  return parseResponse<void>(resp);
}

export async function listLedgerTransactions(params?: {
  statement_id?: number;
  bank_name?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<LedgerListResponse> {
  const query = new URLSearchParams();
  if (params?.statement_id !== undefined)
    query.set('statement_id', String(params.statement_id));
  if (params?.bank_name) query.set('bank_name', params.bank_name);
  if (params?.date_from) query.set('date_from', params.date_from);
  if (params?.date_to) query.set('date_to', params.date_to);
  if (params?.search) query.set('search', params.search);
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  if (params?.offset !== undefined) query.set('offset', String(params.offset));
  const qs = query.toString();
  const resp = await fetch(`/api/ledger/transactions${qs ? `?${qs}` : ''}`);
  return parseResponse<LedgerListResponse>(resp);
}
