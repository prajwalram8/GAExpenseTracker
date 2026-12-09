export type ReconciliationStatus = 'PASSED' | 'FLAGGED';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type ReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type StatementType = 'checking' | 'credit_card';

export type BatchUploadStatus =
  | 'STAGED'
  | 'PASSWORD_REQUIRED'
  | 'INVALID_PASSWORD'
  | 'DUPLICATE'
  | 'SCANNED_PDF_NOT_SUPPORTED'
  | 'PARSE_ERROR';

export interface ValidationIssue {
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  page_number: number | null;
  source_row_index: number | null;
  expected_value: string | null;
  actual_value: string | null;
}

export interface StatementSummary {
  id: number;
  file_sha256: string;
  source_filename: string | null;
  bank_name: string | null;
  account_number_masked: string | null;
  statement_type: StatementType;
  currency: string;
  currency_minor_units: number;
  period_start: string;
  period_end: string;
  opening_balance: string;
  closing_balance: string;
  total_credits: string;
  total_debits: string;
  computed_closing_balance: string;
  discrepancy: string;
  opening_balance_minor: number;
  closing_balance_minor: number;
  total_credits_minor: number;
  total_debits_minor: number;
  parser_name: string;
  page_count: number;
  was_encrypted: boolean;
  reconciliation_status: ReconciliationStatus;
  approval_status: ApprovalStatus;
  approved_at: string | null;
  approval_note: string | null;
  transaction_count: number;
  rejected_count: number;
  issue_count: number;
  ingested_at: string;
}

export interface StagingTransaction {
  id: number;
  statement_id: number;
  transaction_date: string;
  post_date: string | null;
  description: string;
  reference: string | null;
  debit: string;
  credit: string;
  signed_amount: string;
  running_balance: string | null;
  debit_minor: number;
  credit_minor: number;
  signed_amount_minor: number;
  running_balance_minor: number | null;
  page_number: number;
  source_row_index: number;
  raw_text_line: string;
  reconciliation_status: ReconciliationStatus;
  validation_errors: ValidationIssue[];
  review_status: ReviewStatus;
}

export interface StatementDetail {
  statement: StatementSummary;
  validation_errors: ValidationIssue[];
  transactions: StagingTransaction[];
}

export interface BatchUploadItemResult {
  filename: string;
  status: BatchUploadStatus;
  message: string;
  statement: StatementSummary | null;
}

export interface BatchUploadResponse {
  results: BatchUploadItemResult[];
  staged_count: number;
  error_count: number;
}

export interface StagingPatchPayload {
  transaction_date?: string;
  post_date?: string | null;
  description?: string;
  reference?: string | null;
  debit?: string;
  credit?: string;
  review_status?: 'PENDING' | 'REJECTED';
}

export interface StagingPatchResponse {
  statement: StatementSummary;
  validation_errors: ValidationIssue[];
  transaction: StagingTransaction;
}

export interface ApproveStatementResponse {
  statement: StatementSummary;
  committed_count: number;
  rejected_count: number;
}

export interface CoverageCell {
  bank_name: string;
  month: string;
  statement_count: number;
  latest_statement_id: number;
  reconciliation_status: ReconciliationStatus;
  approval_status: ApprovalStatus;
}

export interface CoverageMatrixResponse {
  banks: string[];
  months: string[];
  cells: CoverageCell[];
}

export interface LedgerTransaction {
  id: number;
  staging_transaction_id: number | null;
  statement_id: number;
  bank_name: string | null;
  account_number_masked: string | null;
  statement_type: StatementType;
  currency: string;
  transaction_date: string;
  post_date: string | null;
  description: string;
  reference: string | null;
  debit: string;
  credit: string;
  signed_amount: string;
  running_balance: string | null;
  debit_minor: number;
  credit_minor: number;
  signed_amount_minor: number;
  page_number: number;
  source_row_index: number;
  raw_text_line: string;
  approved_at: string;
}

export interface LedgerListResponse {
  items: LedgerTransaction[];
  total_count: number;
  total_debits: string;
  total_credits: string;
  net_amount: string;
}

export interface ApiErrorBody {
  error_code: string;
  message: string;
  details?: Record<string, unknown> | null;
}
