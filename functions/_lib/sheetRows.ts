// Parsing for the Master - Budget `Checking` tab layout.
// Columns: A Income | B F-Expense | C V-Expense | D Debt | E Savings |
//          F Month | G Year | H Date | I ammount | J Balance |
//          K Description | L Short description (formula) | M Note |
//          N Split ID | O Swiped (Y = checked in the app)
// Row 1 is the header and row 2 is not a transaction (opening balance row),
// so card rows start at row 3. The swipe queue is every row not yet marked
// Y in O — categorized or not (manual awareness pass over all spending).

export interface SheetRowData {
  rowNumber: number; // 1-based
  categories: string[]; // A..E as displayed strings
  month: number | null;
  year: number | null;
  /** Normalized YYYY-MM-DD, or the raw cell text if unparseable. */
  date: string;
  amountCents: number | null;
  /** Column K raw description. */
  rawDescription: string;
  /** Column L text (short/cleaned description formula result), may be ''. */
  columnL: string;
  /** Column M manual note text, may be ''. */
  noteM: string;
  /** Column N split ID ("split#######") on split rows, may be ''. */
  splitIdN: string;
  /** Column O swiped marker ('Y' once checked in the app), may be ''. */
  swipedO: string;
  /** What the card should show: L when non-blank, otherwise K. */
  displayDescription: string;
}

const CATEGORY_COLS = 5;

export function isUncategorized(categories: string[]): boolean {
  return categories.slice(0, CATEGORY_COLS).every((c) => String(c ?? '').trim() === '');
}

/** Parses a sheet amount cell ("-$1,234.56", "-42.50", 1234.5, "(12.00)") to cents. */
export function parseSheetAmountCents(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100);
  }
  if (typeof value !== 'string') return null;
  let text = value.trim().replace(/[$,]/g, '').replace(/\s+/g, '');
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith('-')) negative = true;
  const n = Number(text.replace(/[+-]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.round((negative ? -n : n) * 100);
}

/**
 * Normalizes a sheet date cell to YYYY-MM-DD.
 * Accepts ISO text, M/D/YYYY text, and Sheets serial numbers
 * (days since 1899-12-30). Returns null when unparseable.
 */
export function parseSheetDate(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (us) {
    const [, m, d, y] = us;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return null;
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.replace(/[$,]/g, ''));
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  return null;
}

export function parseSheetRow(row: unknown[], rowIndex0: number): SheetRowData {
  const cell = (col: number): unknown => row[col] ?? '';
  const rawDescription = String(cell(10) ?? '').trim();
  const columnL = String(cell(11) ?? '').trim();
  const parsedDate = parseSheetDate(cell(7));
  return {
    rowNumber: rowIndex0 + 1,
    categories: [0, 1, 2, 3, 4].map((i) => String(cell(i) ?? '').trim()),
    month: toNumberOrNull(cell(5)),
    year: toNumberOrNull(cell(6)),
    date: parsedDate ?? String(cell(7) ?? '').trim(),
    amountCents: parseSheetAmountCents(cell(8)),
    rawDescription,
    columnL,
    noteM: String(cell(12) ?? '').trim(),
    splitIdN: String(cell(13) ?? '').trim(),
    swipedO: String(cell(14) ?? '').trim(),
    displayDescription: columnL || rawDescription,
  };
}

/** True when a parsed row carries enough data to show as a card. */
export function isCardRow(data: SheetRowData): boolean {
  return data.amountCents !== null && (data.rawDescription !== '' || data.columnL !== '');
}

export function matchesExpected(
  data: SheetRowData,
  expected: { date: string; amountCents: number; description: string }
): boolean {
  const wanted = expected.description.trim();
  return (
    data.date === expected.date &&
    data.amountCents === expected.amountCents &&
    (data.rawDescription === wanted || data.displayDescription === wanted)
  );
}

export function isSwiped(data: SheetRowData): boolean {
  return data.swipedO.toUpperCase() === 'Y';
}
