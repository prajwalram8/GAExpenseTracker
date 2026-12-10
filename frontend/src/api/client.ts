import type {
  ApiErrorBody,
  ApproveStatementResponse,
  BatchUploadResponse,
  CategorizationRule,
  CategoryItem,
  CoverageMatrixResponse,
  DashboardInsights,
  EntryKind,
  LedgerListResponse,
  LedgerTransaction,
  ReapplyRulesResponse,
  RuleCreatePayload,
  RulePreviewPayload,
  RulePreviewResponse,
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

function formatValidationDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const parts = detail.map((item) => {
      if (item && typeof item === 'object') {
        const rec = item as { loc?: unknown[]; msg?: string };
        const field = Array.isArray(rec.loc)
          ? rec.loc.filter((part) => part !== 'body').join('.')
          : '';
        if (field && rec.msg) return `${field}: ${rec.msg}`;
        if (rec.msg) return rec.msg;
      }
      return String(item);
    });
    return parts.join('; ');
  }
  return null;
}

async function parseResponse<T>(resp: Response): Promise<T> {
  if (resp.status === 204) {
    return undefined as T;
  }
  const text = await resp.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!resp.ok) {
        const snippet = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
        throw new ApiClientError(
          resp.status,
          'HTTP_ERROR',
          snippet || `Server returned status ${resp.status}. Is the local API running?`,
        );
      }
      throw new ApiClientError(
        resp.status,
        'INVALID_JSON',
        'Received an unexpected non-JSON response from the local API.',
      );
    }
  }

  if (!resp.ok) {
    const err = data as ApiErrorBody | { detail?: unknown } | null;
    if (err && typeof err === 'object' && 'error_code' in err && err.error_code) {
      throw new ApiClientError(resp.status, err.error_code, err.message, err.details);
    }
    const detail =
      err && typeof err === 'object' && 'detail' in err
        ? formatValidationDetail(err.detail)
        : null;
    throw new ApiClientError(
      resp.status,
      'HTTP_ERROR',
      detail ?? `Request failed with status ${resp.status}`,
    );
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
  signal?: AbortSignal,
): Promise<StatementDetail> {
  const resp = await fetch(`/api/statements/${statementId}`, { signal });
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

export interface LedgerQueryParams {
  statement_id?: number;
  bank_name?: string;
  category_id?: number;
  entry_kind?: EntryKind;
  uncategorized_only?: boolean;
  date_from?: string;
  date_to?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

function buildLedgerQuery(params?: LedgerQueryParams): string {
  const query = new URLSearchParams();
  if (params?.statement_id !== undefined)
    query.set('statement_id', String(params.statement_id));
  if (params?.bank_name) query.set('bank_name', params.bank_name);
  if (params?.category_id !== undefined)
    query.set('category_id', String(params.category_id));
  if (params?.entry_kind) query.set('entry_kind', params.entry_kind);
  if (params?.uncategorized_only) query.set('uncategorized_only', 'true');
  if (params?.date_from) query.set('date_from', params.date_from);
  if (params?.date_to) query.set('date_to', params.date_to);
  if (params?.search) query.set('search', params.search);
  if (params?.limit !== undefined) query.set('limit', String(params.limit));
  if (params?.offset !== undefined) query.set('offset', String(params.offset));
  return query.toString();
}

export async function listLedgerTransactions(
  params?: LedgerQueryParams,
  signal?: AbortSignal,
): Promise<LedgerListResponse> {
  const qs = buildLedgerQuery(params);
  const resp = await fetch(`/api/ledger/transactions${qs ? `?${qs}` : ''}`, { signal });
  return parseResponse<LedgerListResponse>(resp);
}

export function buildLedgerExportCsvUrl(params?: LedgerQueryParams): string {
  const qs = buildLedgerQuery(params);
  return `/api/ledger/export.csv${qs ? `?${qs}` : ''}`;
}

// --- Phase 3: Categories, Rules & Insights ---

export async function listCategories(): Promise<CategoryItem[]> {
  const resp = await fetch('/api/categories');
  return parseResponse<CategoryItem[]>(resp);
}

export async function createCategory(payload: {
  name: string;
  default_entry_kind: EntryKind;
  color_hex: string;
  is_spend: boolean;
}): Promise<CategoryItem> {
  const resp = await fetch('/api/categories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<CategoryItem>(resp);
}

export async function listRules(): Promise<CategorizationRule[]> {
  const resp = await fetch('/api/rules');
  return parseResponse<CategorizationRule[]>(resp);
}

export async function createRule(
  payload: RuleCreatePayload,
): Promise<CategorizationRule> {
  const resp = await fetch('/api/rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<CategorizationRule>(resp);
}

export async function patchRule(
  ruleId: number,
  payload: Partial<RuleCreatePayload>,
): Promise<CategorizationRule> {
  const resp = await fetch(`/api/rules/${ruleId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<CategorizationRule>(resp);
}

export async function previewRule(
  payload: RulePreviewPayload,
): Promise<RulePreviewResponse> {
  const resp = await fetch('/api/rules/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<RulePreviewResponse>(resp);
}

export async function deleteRule(ruleId: number): Promise<void> {
  const resp = await fetch(`/api/rules/${ruleId}`, { method: 'DELETE' });
  return parseResponse<void>(resp);
}

export async function reapplyRules(): Promise<ReapplyRulesResponse> {
  const resp = await fetch('/api/rules/reapply', { method: 'POST' });
  return parseResponse<ReapplyRulesResponse>(resp);
}

export async function overrideTransactionCategory(
  txId: number,
  payload: {
    category_id?: number;
    entry_kind?: EntryKind;
    merchant_normalized?: string;
    reset_to_rule?: boolean;
  },
): Promise<LedgerTransaction> {
  const resp = await fetch(`/api/ledger/transactions/${txId}/category`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<LedgerTransaction>(resp);
}

export async function getInsightsDashboard(
  params?: {
    date_from?: string;
    date_to?: string;
    bank_name?: string;
    currency?: string;
  },
  signal?: AbortSignal,
): Promise<DashboardInsights> {
  const query = new URLSearchParams();
  if (params?.date_from) query.set('date_from', params.date_from);
  if (params?.date_to) query.set('date_to', params.date_to);
  if (params?.bank_name) query.set('bank_name', params.bank_name);
  if (params?.currency) query.set('currency', params.currency);
  const qs = query.toString();
  const resp = await fetch(`/api/insights/dashboard${qs ? `?${qs}` : ''}`, { signal });
  return parseResponse<DashboardInsights>(resp);
}
