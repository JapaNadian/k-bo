import { jsonResponse } from '../_lib/auth';
import {
  batchUpdateSheetValues,
  decodeServiceAccountCredentials,
  fetchSheetValues,
  getSheetId,
  sheetTabName,
  spreadsheetsBatchUpdate,
  updateSheetValues,
} from '../_lib/sheets';
import { isSwiped, matchesExpected, parseSheetRow } from '../_lib/sheetRows';
import { CATEGORY_BY_ID } from '../../src/data/categories';
import type { BudgetBucket } from '../../src/types';

// POST /api/sheet-split (session-gated): split one Checking row into
// categorized allocation rows DIRECTLY UNDERNEATH it, while keeping the
// original row exactly as the bank shows it (same amount, date,
// description, short-description L and note M untouched). The original
// row's A:E is cleared (allocations below carry the categories, so Budget
// SUMIFS count the amount once), and it is stamped N = split ID, O = "Y".
//   - Every part becomes an inserted row below the original with its own
//     A:E category, amount in I, note in M, same F:H/K/L as the original,
//     O = "Y", and the shared split ID in N (format "split" + 7 digits).
//     sheet-cards excludes O=Y rows, so nothing here reappears as a card.
//   - Inserted rows inherit formatting/data-validation from the row above.
//   - J on inserted rows links to the previous J (=J<prev>) rather than
//     adding the part again: the original row already moved the bank
//     balance by the full amount, allocations just carry it forward.
//     The next existing row's own J formula adjusts automatically on insert.
// The target row is re-verified by date/amount/description, like
// sheet-categorize.

const BUCKET_COLUMN: Record<BudgetBucket, number> = {
  Income: 0,
  'F-Expense': 1,
  'V-Expense': 2,
  Debt: 3,
  Savings: 4,
};

interface SplitPart {
  amountCents: number;
  categoryId: string;
  note?: string;
}

function categoryValues(categoryId: string): string[] {
  const category = CATEGORY_BY_ID[categoryId];
  const values = ['', '', '', '', ''];
  values[BUCKET_COLUMN[category.bucket]] = category.sheetValue;
  return values;
}

function makeSplitId(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 10000000;
  return `split${String(n).padStart(7, '0')}`;
}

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
    parts?: unknown;
    expected?: { date?: unknown; amountCents?: unknown; description?: unknown };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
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
  const rawParts = Array.isArray(body.parts) ? body.parts : [];
  if (rawParts.length < 2) {
    return jsonResponse({ error: 'A split needs at least 2 parts' }, 400);
  }
  const parts: SplitPart[] = [];
  for (const raw of rawParts) {
    const p = raw as Partial<SplitPart>;
    if (!Number.isInteger(p.amountCents) || p.amountCents === 0) {
      return jsonResponse({ error: 'Every split part needs a nonzero amount' }, 400);
    }
    if (typeof p.categoryId !== 'string' || !CATEGORY_BY_ID[p.categoryId]) {
      return jsonResponse({ error: 'Unknown category in split parts' }, 400);
    }
    parts.push({
      amountCents: p.amountCents as number,
      categoryId: p.categoryId,
      note: typeof p.note === 'string' ? p.note.trim() : '',
    });
  }
  const totalCents = parts.reduce((sum, p) => sum + p.amountCents, 0);
  if (totalCents !== expected.amountCents) {
    return jsonResponse({ error: 'Split parts must add up to the original amount' }, 400);
  }
  const sign = Math.sign(expected.amountCents as number);
  if (sign === 0 || parts.some((p) => Math.sign(p.amountCents) !== sign)) {
    return jsonResponse({ error: 'Split parts must match the transaction sign' }, 400);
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

  const expectedNorm = {
    date: expected.date,
    amountCents: expected.amountCents as number,
    description: expected.description.trim(),
  };
  const parsed = rows.map((row, i) => parseSheetRow(row, i));
  const candidates = parsed.filter(
    (d) =>
      d.rowNumber > 2 &&
      !isSwiped(d) &&
      !d.splitIdN.startsWith('split') &&
      matchesExpected(d, expectedNorm)
  );
  let target = candidates.find((d) => d.rowNumber === body.rowNumber);
  if (!target) {
    if (candidates.length === 1) {
      target = candidates[0];
    } else if (candidates.length === 0) {
      return jsonResponse(
        { error: 'This line has already been categorized or changed in the sheet — refresh the queue.' },
        409
      );
    } else {
      return jsonResponse(
        { error: 'Multiple identical blank lines match this card — refresh and retry.' },
        409
      );
    }
  }

  const row = target.rowNumber;
  const insertCount = parts.length;
  const splitId = makeSplitId();
  const dateParts = target.date.split('-').map(Number);
  const month = target.month ?? dateParts[1] ?? null;
  const year = target.year ?? dateParts[0] ?? null;

  // 1) Insert one row per part directly underneath the original, inheriting
  //    formatting and data-validation dropdowns from the row above.
  try {
    const sheetId = await getSheetId(env, sheetTabName(env));
    await spreadsheetsBatchUpdate(env, [
      {
        insertDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: row, // 0-based: insert after 1-based row `row`
            endIndex: row + insertCount,
          },
          inheritFromBefore: true,
        },
      },
    ]);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to insert split rows in Google Sheet' },
      502
    );
  }

  // 2) Preserve the original bank row: clear its A:E (allocations below
  //    carry the categories), stamp N = split ID and O = Y. Amount, date,
  //    K/L/M and all formulas on the original row stay untouched. Then fill
  //    every inserted allocation row (A:O).
  const updates: Array<{ range: string; values: unknown[][] }> = [
    { range: `A${row}:E${row}`, values: [['', '', '', '', '']] },
    { range: `N${row}`, values: [[splitId]] },
    { range: `O${row}`, values: [['Y']] },
  ];
  parts.forEach((part, i) => {
    const insertRow = row + 1 + i;
    updates.push({
      range: `A${insertRow}:O${insertRow}`,
      values: [
        [
          ...categoryValues(part.categoryId),
          month,
          year,
          target.date,
          part.amountCents / 100,
          '',
          target.rawDescription,
          target.columnL,
          part.note || target.noteM,
          splitId,
          'Y',
        ],
      ],
    });
  });

  try {
    await batchUpdateSheetValues(env, updates, 'RAW');
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to update Google Sheet' },
      502
    );
  }

  // 3) Balance links for inserted rows (USER_ENTERED so "=" parses as a
  //    formula): each carries the previous row's balance forward unchanged —
  //    allocations don't move the bank balance a second time. Best-effort.
  let formulasFilled = false;
  try {
    const formulas = parts.map((_, i) => {
      const r = row + 1 + i;
      return [`=J${r - 1}`];
    });
    await updateSheetValues(
      env,
      `J${row + 1}:J${row + insertCount}`,
      formulas,
      'USER_ENTERED'
    );
    formulasFilled = true;
  } catch {
    formulasFilled = false;
  }

  return jsonResponse({
    ok: true,
    rowNumberUsed: row,
    insertedParts: insertCount,
    appendedParts: insertCount,
    startRow: row + 1,
    splitId,
    formulasFilled,
  });
}
