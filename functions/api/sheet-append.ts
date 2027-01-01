import { jsonResponse } from '../_lib/auth';
import { appendRowsToSheet, decodeServiceAccountCredentials, updateSheetValues } from '../_lib/sheets';
import { loadStateFromDb, saveStateToDb } from './state';
import { toCheckingRow } from '../../src/lib/sync';
import type { BudgetTransaction, SyncState } from '../../src/types';

// POST /api/sheet-append (session-gated by _middleware):
// appends every categorized, not-yet-exported transaction to the Google
// Sheet as one Checking row each, then stamps exportedAt on them so a
// second tap (or a second device) never duplicates rows. Copy-for-Sheets
// TSV remains available as a manual fallback.
export async function onRequestPost(context: any): Promise<Response> {
  const { env } = context;
  if (!env.DB) return jsonResponse({ error: 'Database is not configured' }, 500);
  if (!env.SPREADSHEET_ID) {
    return jsonResponse({ error: 'SPREADSHEET_ID is not configured' }, 500);
  }
  try {
    decodeServiceAccountCredentials(env);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Google credentials are not configured' }, 500);
  }

  const state = (await loadStateFromDb(env.DB)) as SyncState | null;
  const transactions: Record<string, BudgetTransaction> = state?.transactions ?? {};
  const pending = Object.values(transactions)
    .filter(
      (t) =>
        t.status !== 'removed' &&
        t.reviewStatus === 'categorized' &&
        !t.exportedAt &&
        // Sheet-sourced rows already live in Google Sheets — never append them.
        t.source !== 'sheet'
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.externalId.localeCompare(b.externalId));

  if (pending.length === 0) {
    return jsonResponse({ ok: true, appended: 0 });
  }

  const rows = pending.map((txn) => {
    const r = toCheckingRow(txn);
    return [
      r.income,
      r.fixedExpense,
      r.variableExpense,
      r.debt,
      r.savings,
      String(r.month),
      String(r.year),
      r.date,
      r.amount,
      r.balance,
      r.description.replace(/[\t\r\n]+/g, ' '),
      '', // L short description (legacy rows: display falls back to K)
      txn.note || '', // M note
      '', // N split ID
      'Y', // O swiped — already checked in the app, don't resurface as a card
    ];
  });

  let updatedRange = '';
  try {
    updatedRange = await appendRowsToSheet(env, rows);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Google Sheets append failed' },
      502
    );
  }

  // Fill Balance formulas in J for the new rows (J<start> = J<prev> + I<row>,
  // matching the sheet's own J3 =I2+I3 pattern) so balances carry forward.
  const rangeMatch = updatedRange.match(/!?\S*?(\d+)(?::[A-Z]+\d+)?$/);
  const startRow = rangeMatch ? Number(rangeMatch[1]) : NaN;
  if (Number.isFinite(startRow)) {
    try {
      const formulas = pending.map((_, i) => {
        const row = startRow + i;
        return [`=J${row - 1}+I${row}`];
      });
      await updateSheetValues(
        env,
        `J${startRow}:J${startRow + pending.length - 1}`,
        formulas,
        'USER_ENTERED'
      );
    } catch {
      // Rows are appended; a missing J formula is cosmetic — don't fail the export.
    }
  }

  // Only mark exported AFTER Google accepted the rows.
  const nowIso = new Date().toISOString();
  for (const txn of pending) {
    transactions[txn.externalId] = { ...txn, exportedAt: nowIso, updatedAt: nowIso };
  }
  await saveStateToDb(env.DB, { ...state, transactions });
  return jsonResponse({ ok: true, appended: pending.length });
}
