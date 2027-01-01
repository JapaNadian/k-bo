export type BudgetBucket =
  | 'Income'
  | 'F-Expense'
  | 'V-Expense'
  | 'Debt'
  | 'Savings';

export interface CategoryItem {
  id: string;
  label: string;
  sheetValue: string;
  bucket: BudgetBucket;
  bucketLabel: string;
}

export type TransactionStatus = 'pending' | 'posted' | 'removed';

export type ReviewStatus = 'unreviewed' | 'categorized' | 'skipped';

/**
 * Raw subset of a Plaid `/transactions/sync` transaction object.
 * Note: In Plaid, outflows (spending) are POSITIVE numbers and inflows (income) are NEGATIVE.
 */
export interface PlaidRawTransaction {
  transaction_id: string;
  account_id: string;
  amount: number;
  iso_currency_code?: string | null;
  date: string; // YYYY-MM-DD
  authorized_date?: string | null;
  name: string;
  merchant_name?: string | null;
  pending: boolean;
  pending_transaction_id?: string | null;
  personal_finance_category?: {
    primary?: string;
    detailed?: string;
  } | null;
}

export interface PlaidSyncBatch {
  added: PlaidRawTransaction[];
  modified: PlaidRawTransaction[];
  removed: Array<{ transaction_id: string }>;
  next_cursor: string;
  has_more?: boolean;
}

/**
 * Normalized transaction stored in our app and ready to export to `Master - Budget`.
 * Sign convention matches the `Checking` tab:
 *   outflows (spending) = NEGATIVE cents (e.g. -4250 for -$42.50)
 *   inflows (income)    = POSITIVE cents (e.g. 206131 for $2,061.31)
 */
export interface BudgetTransaction {
  externalId: string;
  accountId: string;
  merchant: string;
  description: string;
  amountCents: number;
  date: string; // YYYY-MM-DD
  status: TransactionStatus;
  reviewStatus: ReviewStatus;
  suggestedCategoryId: string | null;
  categoryId: string | null;
  note: string;
  source: 'plaid' | 'csv' | 'manual' | 'sample' | 'sheet';
  pendingExternalId?: string | null;
  updatedAt: string;
  /** Set server-side once this row has been appended to Google Sheets. */
  exportedAt?: string | null;
  /** 1-based Google Sheet row number (source === 'sheet' only). */
  sheetRowNumber?: number;
}

/** One part of a split: signed cents using the same sign convention as BudgetTransaction. */
export interface SplitPartInput {
  amountCents: number;
  categoryId: string;
  note?: string;
}

export interface SyncState {
  cursor: string | null;
  transactions: Record<string, BudgetTransaction>;
  lastSyncedAt: string | null;
}

/** Structured snapshot of the `Budget Sheet - Master` tab (all values as displayed strings). */
export interface BudgetViewData {
  /** Sheet control cells J1 (year) / K5 (month), as displayed. */
  year: string;
  month: string;
  income: { rows: Array<{ label: string; description: string; amount: string }>; total: string };
  fixed: {
    rows: Array<{ label: string; due: string; amount: string }>;
    total: string;
  };
  variable: {
    rows: Array<{ label: string; current: string; previous: string; twoMonthsAgo: string }>;
    totals: { current: string; previous: string; twoMonthsAgo: string; average: string };
  };
  debt: {
    rows: Array<{
      account: string;
      dueDate: string;
      payment: string;
      rate: string;
      totalOwed: string;
      monthsRemaining: string;
    }>;
    totalMonthly: string;
  };
  savings: { rows: Array<{ label: string; amount: string }>; total: string };
  cashFlow: {
    income: string;
    fixedExpenses: string;
    variableExpenses: string;
    debt: string;
    savings: string;
    remaining: string;
  };
  forecast: {
    estimatedIncome: string;
    estimatedIncomeWindow: string;
    spendingSoFar: string;
    estimatedEnding: string;
  };
  /** Underlying Checking lines per category key, e.g. "fixed:Rent/Mortgage". */
  drilldowns?: Record<
    string,
    Array<{ date: string; description: string; amount: string; period?: string }>
  >;
  mode?: 'sheet' | 'computed';
  /** Six months ending at the selected month, computed from Checking (for trend/MoM panels). */
  trend?: Array<{
    year: number;
    month: number;
    label: string;
    incomeCents: number;
    fixedCents: number;
    variableCents: number;
    debtCents: number;
    savingsCents: number;
    netCents: number;
  }>;
  reflection: string;
}

/**
 * Matches the exact 11 columns of the `Checking` tab in `Master - Budget`:
 * Income | F-Expense | V-Expense | Debt | Savings | Month | Year | Date | ammount | Balance | Description
 */
export interface SheetCheckingRow {
  income: string;
  fixedExpense: string;
  variableExpense: string;
  debt: string;
  savings: string;
  month: number;
  year: number;
  date: string; // YYYY-MM-DD
  amount: string; // e.g. -42.50
  balance: string;
  description: string;
  externalId: string;
}
