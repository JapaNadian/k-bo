import { jsonResponse } from '../_lib/auth';
import {
  batchUpdateSheetValues,
  decodeServiceAccountCredentials,
  fetchSheetValues,
} from '../_lib/sheets';
import { isSwiped, matchesExpected, parseSheetRow } from '../_lib/sheetRows';
import { CATEGORY_BY_ID } from '../../src/data/categories';
import type { BudgetBucket } from '../../src/types';

// POST /api/sheet-categorize (session-gated): mark one Checking row as
// swiped/checked. Writes in ONE batchUpdate:
//   - A:E  = chosen category in its bucket column (overwrites whatever
//            category was there — approving an already-categorized row
//            confirms it, picking another corrects it)
//   - M    = user's note (only when a note was given; existing M kept otherwise)
//   - O    = "Y" (swiped/checked marker)
// F:K and L (short-description formula) are never touched. The target row
// is re-verified by date/amount/description and must not already be
// swiped (O = Y), so two devices can't double-process the same line.

const BUCKET_COLUMN: Record<BudgetBucket, number> = {
  Income: 0,
  'F-Expense': 1,
  'V-Expense': 2,
  Debt: 3,
  Savings: 4,
};

export async function onRequestPost(context: any): Promise<Response> {
  const { request, env } = context;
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

  let body: {
    rowNumber?: unknown;
    categoryId?: unknown;
    note?: unknown;
    expected?: { date?: unknown; amountCents?: unknown; description?: unknown };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }
  const category =
    typeof body.categoryId === 'string' ? CATEGORY_BY_ID[body.categoryId] : undefined;
  if (!category) {
    return jsonResponse({ error: 'Unknown category' }, 400);
  }
  const expected = body.expected;
  if (
    !expected ||
    typeof expected.date !== 'string' ||
    !Number.isInteger(expected.amountCents) ||
    typeof expected.description !== 'string'
  ) {
    return jsonResponse({ error: 'Expected card snapshot (date, amountCents, description)' }, 400);
  }
  const note = typeof body.note === 'string' ? body.note.trim() : '';

  let rows: unknown[][];
  try {
    rows = await fetchSheetValues(env, 'A:O');
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to read Google Sheet' },
      502
    );
  }

  const expectedNorm = {
    date: expected.date,
    amountCents: expected.amountCents as number,
    description: expected.description.trim(),
  };
  const parsed = rows.map((row, i) => parseSheetRow(row, i));
  const candidates = parsed.filter(
    (d) => d.rowNumber > 2 && !isSwiped(d) && matchesExpected(d, expectedNorm)
  );

  let target = candidates.find((d) => d.rowNumber === body.rowNumber);
  if (!target) {
    if (candidates.length === 1) {
      target = candidates[0];
    } else if (candidates.length === 0) {
      return jsonResponse(
        { error: 'This line has already been checked or changed in the sheet — refresh the queue.' },
        409
      );
    } else {
      return jsonResponse(
        { error: 'Multiple identical unchecked lines match this card — refresh and retry.' },
        409
      );
    }
  }

  const categoryValues = ['', '', '', '', ''];
  categoryValues[BUCKET_COLUMN[category.bucket]] = category.sheetValue;
  const updates: Array<{ range: string; values: unknown[][] }> = [
    { range: `A${target.rowNumber}:E${target.rowNumber}`, values: [categoryValues] },
    { range: `O${target.rowNumber}`, values: [['Y']] },
  ];
  if (note) {
    updates.push({ range: `M${target.rowNumber}`, values: [[note]] });
  }

  try {
    await batchUpdateSheetValues(env, updates, 'RAW');
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to update Google Sheet' },
      502
    );
  }
  return jsonResponse({ ok: true, rowNumberUsed: target.rowNumber });
}
