import { jsonResponse } from '../_lib/auth';
import { decodeServiceAccountCredentials, fetchSheetValues } from '../_lib/sheets';
import { isCardRow, isSwiped, parseSheetRow } from '../_lib/sheetRows';
import { CATEGORIES } from '../../src/data/categories';
import type { BudgetBucket, BudgetTransaction } from '../../src/types';

// GET /api/sheet-cards (session-gated): every not-yet-swiped Checking row
// as a card, categorized or not — the point is a manual awareness pass over
// all spending. Rows 1 (header) and 2 (opening balance) are skipped.
// Card data comes from F:K; display text is L (short description) when
// non-blank, else K. A row already categorized in A:E arrives with that
// category pre-filled (approving confirms it, picking another overwrites
// it via sheet-categorize). M (note) rides along on the card. Rows marked
// Y in O (swiped) never reappear, including split-source originals.
const BUCKETS: BudgetBucket[] = ['Income', 'F-Expense', 'V-Expense', 'Debt', 'Savings'];

export async function onRequestGet(context: any): Promise<Response> {
  const { env } = context;
  if (!env.SPREADSHEET_ID) {
    return jsonResponse({ error: 'SPREADSHEET_ID is not configured' }, 500);
  }
  try {
    decodeServiceAccountCredentials(env);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Google credentials are not configured' },
      500
    );
  }

  let rows: unknown[][];
  try {
    rows = await fetchSheetValues(env, 'A:O');
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to read Google Sheet' },
      502
    );
  }

  const nowIso = new Date().toISOString();
  const cards: BudgetTransaction[] = [];
  rows.forEach((row, index) => {
    const rowNumber = index + 1;
    if (rowNumber <= 2) return; // header (1) + opening-balance row (2)
    const data = parseSheetRow(row, index);
    if (isSwiped(data)) return;
    if (!isCardRow(data)) return;

    // Existing category from A:E (first non-blank bucket column wins).
    let existingCategoryId: string | null = null;
    for (let col = 0; col < 5; col++) {
      const label = data.categories[col];
      if (label) {
        const found = CATEGORIES.find(
          (c) => c.bucket === BUCKETS[col] && c.sheetValue.toLowerCase() === label.toLowerCase()
        );
        existingCategoryId = found?.id ?? null;
        break;
      }
    }

    cards.push({
      externalId: `sheet:${rowNumber}`,
      accountId: 'sheet-checking',
      merchant: data.displayDescription,
      description: data.rawDescription || data.displayDescription,
      amountCents: data.amountCents as number,
      date: data.date,
      status: 'posted',
      reviewStatus: 'unreviewed',
      // Pre-fill with whatever the sheet already says (Gemini/user); blank
      // rows have no suggestion, so Approve falls through to the picker.
      suggestedCategoryId: existingCategoryId,
      categoryId: existingCategoryId,
      note: data.noteM,
      source: 'sheet',
      pendingExternalId: null,
      updatedAt: nowIso,
      exportedAt: null,
      sheetRowNumber: rowNumber,
    });
  });

  return jsonResponse({ cards, fetchedAt: nowIso });
}
