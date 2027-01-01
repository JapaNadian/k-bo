import { CATEGORY_BY_ID, suggestCategoryId } from '../data/categories';
import type {
  BudgetTransaction,
  PlaidRawTransaction,
  PlaidSyncBatch,
  SheetCheckingRow,
  SplitPartInput,
  SyncState,
} from '../types';

export function createEmptySyncState(): SyncState {
  return {
    cursor: null,
    transactions: {},
    lastSyncedAt: null,
  };
}

/**
 * Converts a Plaid raw amount (outflow POSITIVE, inflow NEGATIVE)
 * into Checking-sheet cents (outflow NEGATIVE, inflow POSITIVE).
 */
export function plaidAmountToCents(plaidAmount: number): number {
  return Math.round(-plaidAmount * 100);
}

export function formatCurrency(amountCents: number): string {
  const abs = Math.abs(amountCents) / 100;
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amountCents < 0 ? `-$${formatted}` : `+$${formatted}`;
}

export function formatSheetAmount(amountCents: number): string {
  return (amountCents / 100).toFixed(2);
}

export function formatSheetDate(isoDate: string): {
  month: number;
  year: number;
  date: string;
} {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return { month: 0, year: 0, date: isoDate };
  }
  const [year, month] = parts;
  // ISO format (YYYY-MM-DD) per the Checking sheet's Date column convention.
  return { month, year, date: isoDate };
}

export function normalizePlaidTransaction(
  raw: PlaidRawTransaction,
  existing?: BudgetTransaction,
  source: BudgetTransaction['source'] = 'plaid',
  nowIso = new Date().toISOString()
): BudgetTransaction {
  const amountCents = plaidAmountToCents(raw.amount);
  const merchant = raw.merchant_name?.trim() || raw.name.trim();
  const suggestedCategoryId =
    existing?.suggestedCategoryId ?? suggestCategoryId(raw.name, amountCents);

  return {
    externalId: raw.transaction_id,
    accountId: raw.account_id,
    merchant,
    description: raw.name.trim(),
    amountCents,
    date: raw.date,
    status: raw.pending ? 'pending' : 'posted',
    reviewStatus: existing?.reviewStatus ?? 'unreviewed',
    suggestedCategoryId,
    categoryId: existing?.categoryId ?? null,
    note: existing?.note ?? '',
    source: existing?.source ?? source,
    pendingExternalId: raw.pending_transaction_id ?? null,
    updatedAt: nowIso,
  };
}

/**
 * Applies a cursor-based Plaid `/transactions/sync` batch idempotently:
 * - Deduplicates by `transaction_id`
 * - Replaces pending transactions when a posted transaction links via `pending_transaction_id`
 *   (preserving any category or note the user already chose!)
 * - Applies `modified` updates without duplicating or losing user categorization
 * - Marks `removed` transactions with status `removed` so budget totals stay accurate
 */
export function applySyncBatch(
  state: SyncState,
  batch: PlaidSyncBatch,
  source: BudgetTransaction['source'] = 'plaid',
  nowIso = new Date().toISOString()
): SyncState {
  const nextTransactions: Record<string, BudgetTransaction> = {
    ...state.transactions,
  };

  const upsert = (raw: PlaidRawTransaction) => {
    const existingById = nextTransactions[raw.transaction_id];
    const existingPending =
      raw.pending_transaction_id && nextTransactions[raw.pending_transaction_id]
        ? nextTransactions[raw.pending_transaction_id]
        : undefined;

    const prior = existingById ?? existingPending;

    // Remove the old pending record once the posted transaction arrives
    if (raw.pending_transaction_id && raw.pending_transaction_id !== raw.transaction_id) {
      delete nextTransactions[raw.pending_transaction_id];
    }

    nextTransactions[raw.transaction_id] = normalizePlaidTransaction(
      raw,
      prior,
      source,
      nowIso
    );
  };

  for (const raw of batch.added) {
    upsert(raw);
  }

  for (const raw of batch.modified) {
    upsert(raw);
  }

  for (const rem of batch.removed) {
    const existing = nextTransactions[rem.transaction_id];
    if (existing) {
      nextTransactions[rem.transaction_id] = {
        ...existing,
        status: 'removed',
        updatedAt: nowIso,
      };
    }
  }

  return {
    cursor: batch.next_cursor,
    transactions: nextTransactions,
    lastSyncedAt: nowIso,
  };
}

/**
 * Splits one transaction into multiple categorized records whose amounts sum
 * EXACTLY to the original (same sign convention throughout). Each part keeps
 * the original merchant/description/date and becomes its own BudgetTransaction
 * (reviewStatus 'categorized'), so Checking export emits one row per part.
 * Child ids are derived deterministically (`<id>::split:<n>`), so a part can
 * itself be split further. Pending transactions are rejected: their posted
 * amount may differ, and sync replacement would double-count the parts.
 */
export function splitTransaction(
  txn: BudgetTransaction,
  parts: SplitPartInput[],
  nowIso = new Date().toISOString()
): BudgetTransaction[] {
  if (txn.status === 'pending') {
    throw new Error('Pending transactions cannot be split until they post');
  }
  if (txn.status === 'removed') {
    throw new Error('Removed transactions cannot be split');
  }
  if (parts.length < 2) {
    throw new Error('A split needs at least 2 parts');
  }
  const sign = Math.sign(txn.amountCents);
  if (sign === 0) {
    throw new Error('A $0.00 transaction cannot be split');
  }
  let total = 0;
  for (const part of parts) {
    if (!CATEGORY_BY_ID[part.categoryId]) {
      throw new Error(`Unknown category: ${part.categoryId}`);
    }
    if (part.amountCents === 0 || Math.sign(part.amountCents) !== sign) {
      throw new Error('Every split part must be nonzero and match the transaction sign');
    }
    total += part.amountCents;
  }
  if (total !== txn.amountCents) {
    throw new Error(
      `Split parts must add up to the original amount (${txn.amountCents} cents), got ${total}`
    );
  }
  return parts.map((part, i) => ({
    ...txn,
    externalId: `${txn.externalId}::split:${i + 1}`,
    amountCents: part.amountCents,
    categoryId: part.categoryId,
    suggestedCategoryId: part.categoryId,
    note: part.note?.trim() ?? '',
    reviewStatus: 'categorized' as const,
    updatedAt: nowIso,
  }));
}

/** Replaces a transaction in state with its split parts. Throws if the id is unknown. */
export function applySplit(
  state: SyncState,
  externalId: string,
  parts: SplitPartInput[],
  nowIso = new Date().toISOString()
): SyncState {
  const txn = state.transactions[externalId];
  if (!txn) {
    throw new Error(`Transaction not found: ${externalId}`);
  }
  const children = splitTransaction(txn, parts, nowIso);
  const transactions: Record<string, BudgetTransaction> = { ...state.transactions };
  delete transactions[externalId];
  for (const child of children) {
    transactions[child.externalId] = child;
  }
  return { ...state, transactions };
}

/**
 * Converts a categorized transaction into a row matching the exact 11 columns
 * of `Master - Budget` → `Checking`.
 */
export function toCheckingRow(txn: BudgetTransaction): SheetCheckingRow {
  const cat = txn.categoryId ? CATEGORY_BY_ID[txn.categoryId] : null;
  const { month, year, date } = formatSheetDate(txn.date);
  const fullDesc = txn.note.trim()
    ? `${txn.note.trim()} — ${txn.description}`
    : txn.description;

  return {
    income: cat?.bucket === 'Income' ? cat.sheetValue : '',
    fixedExpense: cat?.bucket === 'F-Expense' ? cat.sheetValue : '',
    variableExpense: cat?.bucket === 'V-Expense' ? cat.sheetValue : '',
    debt: cat?.bucket === 'Debt' ? cat.sheetValue : '',
    savings: cat?.bucket === 'Savings' ? cat.sheetValue : '',
    month,
    year,
    date,
    amount: formatSheetAmount(txn.amountCents),
    balance: '',
    description: fullDesc,
    externalId: txn.externalId,
  };
}

export function buildCheckingTsv(txns: BudgetTransaction[]): string {
  const header = [
    'Income',
    'F-Expense',
    'V-Expense',
    'Debt',
    'Savings',
    'Month',
    'Year',
    'Date',
    'ammount',
    'Balance',
    'Description',
  ].join('\t');

  const rows = txns
    .filter((t) => t.status !== 'removed' && t.reviewStatus === 'categorized')
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => {
      const r = toCheckingRow(t);
      return [
        r.income,
        r.fixedExpense,
        r.variableExpense,
        r.debt,
        r.savings,
        r.month,
        r.year,
        r.date,
        r.amount,
        r.balance,
        r.description.replace(/[\t\r\n]+/g, ' '),
      ].join('\t');
    });

  return [header, ...rows].join('\n');
}

/**
 * Simple CSV importer for bank downloads with headers like Date, Amount, Description.
 */
export function parseBankCsv(csvText: string): PlaidRawTransaction[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const dateIdx = headers.findIndex((h) => h.includes('date'));
  const amtIdx = headers.findIndex((h) => h.includes('amount') || h.includes('ammount'));
  const descIdx = headers.findIndex((h) => h.includes('desc') || h.includes('memo') || h.includes('name'));

  if (dateIdx === -1 || amtIdx === -1 || descIdx === -1) return [];

  const results: PlaidRawTransaction[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const rawDate = cols[dateIdx];
    const rawAmt = Number((cols[amtIdx] ?? '').replace(/[$,]/g, ''));
    const desc = cols[descIdx] ?? '';
    if (!rawDate || Number.isNaN(rawAmt) || !desc) continue;

    // Normalize MM/DD/YYYY -> YYYY-MM-DD if needed
    let isoDate = rawDate;
    const slashMatch = rawDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashMatch) {
      const [, m, d, y] = slashMatch;
      isoDate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }

    // Bank CSVs usually follow negative=outflow, positive=inflow.
    // Convert to Plaid convention here because `normalizePlaidTransaction` flips it back.
    const plaidAmount = -rawAmt;
    const stableHash = `${isoDate}_${rawAmt.toFixed(2)}_${desc.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;

    results.push({
      transaction_id: `csv_${stableHash}`,
      account_id: 'acc_csv_import',
      amount: plaidAmount,
      date: isoDate,
      name: desc,
      pending: false,
    });
  }

  return results;
}
