export type ReconciliationStatus = 'PASSED' | 'FLAGGED';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type ReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type StatementType = 'checking' | 'credit_card';

export type EntryKind =
  | 'EXPENSE'
  | 'REFUND'
  | 'FEE_INTEREST'
  | 'CARD_PAYMENT'
  | 'EPP_ADJUSTMENT'
  | 'CASHBACK'
  | 'INCOME'
  | 'TRANSFER';

export type MatchField = 'description' | 'bank_name' | 'reference';
export type MatchType = 'contains' | 'regex' | 'starts_with' | 'exact';
export type RuleDirection = 'any' | 'debit' | 'credit';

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
  category_id: number | null;
  category_slug: string;
  category_name: string;
  category_color: string;
  entry_kind: EntryKind;
  merchant_normalized: string | null;
  matched_rule_id: number | null;
  is_manual_override: boolean;
  approved_at: string;
}

export interface LedgerListResponse {
  items: LedgerTransaction[];
  total_count: number;
  total_debits: string;
  total_credits: string;
  net_amount: string;
  real_spend: string;
  card_payments: string;
  refunds_credits: string;
}

export interface CategoryItem {
  id: number;
  slug: string;
  name: string;
  default_entry_kind: EntryKind;
  color_hex: string;
  is_spend: boolean;
  is_system: boolean;
  transaction_count: number;
}

export interface CategorizationRule {
  id: number;
  name: string;
  priority: number;
  match_field: MatchField;
  match_type: MatchType;
  pattern: string;
  direction: RuleDirection;
  bank_filter: string | null;
  category_id: number;
  category_name: string;
  category_slug: string;
  category_color: string;
  entry_kind: EntryKind;
  merchant_normalized: string | null;
  is_active: boolean;
  created_at: string;
}

export interface RuleCreatePayload {
  name: string;
  priority: number;
  match_field: MatchField;
  match_type: MatchType;
  pattern: string;
  direction: RuleDirection;
  bank_filter?: string | null;
  category_id: number;
  entry_kind: EntryKind;
  merchant_normalized?: string | null;
  is_active?: boolean;
}

export interface RulePreviewPayload {
  priority: number;
  match_field: MatchField;
  match_type: MatchType;
  pattern: string;
  direction: RuleDirection;
  bank_filter?: string | null;
  category_id: number;
  entry_kind: EntryKind;
  merchant_normalized?: string | null;
  exclude_rule_id?: number | null;
}

export interface RulePreviewSample {
  transaction_id: number;
  transaction_date: string;
  bank_name: string | null;
  description: string;
  amount: string;
  currency: string;
  current_category_name: string;
  proposed_category_name: string;
  would_change: boolean;
  is_manual_override: boolean;
  shadowed_by_higher_priority: boolean;
}

export interface RulePreviewResponse {
  match_count: number;
  would_change_count: number;
  protected_manual_count: number;
  shadowed_count: number;
  samples: RulePreviewSample[];
}

export interface ReapplyRulesResponse {
  evaluated_count: number;
  updated_count: number;
  skipped_manual_count: number;
}

export interface InsightsKpis {
  currency: string;
  net_spend: string;
  gross_spend: string;
  total_refunds: string;
  total_fees_interest: string;
  total_cashback: string;
  total_card_payments: string;
  transaction_count: number;
  spend_transaction_count: number;
  uncategorized_count: number;
}

export interface TopMover {
  category_id: number | null;
  category_name: string;
  category_color: string;
  current_month: string;
  previous_month: string;
  current_spend: string;
  previous_spend: string;
  delta_amount: string;
  delta_pct: string | null;
}

export interface InsightsComparisons {
  latest_month: string | null;
  latest_month_spend: string;
  previous_month: string | null;
  previous_month_spend: string | null;
  mom_delta_amount: string | null;
  mom_delta_pct: string | null;
  three_month_avg_spend: string | null;
  vs_three_month_avg_amount: string | null;
  vs_three_month_avg_pct: string | null;
  months_in_average: number;
  top_mover: TopMover | null;
}

export interface MonthlyTrendPoint {
  month: string;
  gross_spend: string;
  refunds: string;
  fees_interest: string;
  net_spend: string;
  net_spend_minor: number;
  card_payments: string;
  cashback: string;
  tx_count: number;
  mom_change_amount: string | null;
  mom_change_pct: string | null;
}

export interface CategoryBreakdownItem {
  category_id: number | null;
  slug: string;
  name: string;
  color_hex: string;
  net_spend: string;
  net_spend_minor: number;
  tx_count: number;
  share_pct: string;
}

export interface TopMerchantItem {
  merchant: string;
  category_name: string;
  category_color: string;
  net_spend: string;
  tx_count: number;
  avg_amount: string;
  last_date: string;
}

export interface BankComparisonItem {
  bank_name: string;
  net_spend: string;
  fees_interest: string;
  cashback: string;
  net_benefit: string;
  card_payments: string;
  tx_count: number;
}

export interface RecurringChargeItem {
  merchant: string;
  category_name: string;
  months_seen: number;
  typical_amount: string;
  total_spent: string;
  last_date: string;
}

export interface SpendOutlierItem {
  transaction_id: number;
  transaction_date: string;
  merchant: string;
  description: string;
  category_name: string;
  bank_name: string;
  amount: string;
  category_avg: string;
  multiple_of_avg: string;
}

export interface DashboardInsights {
  kpis: InsightsKpis;
  comparisons: InsightsComparisons;
  available_currencies: string[];
  available_banks: string[];
  monthly_trend: MonthlyTrendPoint[];
  category_breakdown: CategoryBreakdownItem[];
  top_merchants: TopMerchantItem[];
  bank_comparison: BankComparisonItem[];
  recurring_charges: RecurringChargeItem[];
  outliers: SpendOutlierItem[];
}

export interface ApiErrorBody {
  error_code: string;
  message: string;
  details?: Record<string, unknown> | null;
}
