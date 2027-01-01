import type { BudgetTransaction, BudgetViewData, SyncState } from '../types';

/** Thrown when the server says the session is missing/expired (HTTP 401). */
export class AuthRequiredError extends Error {
  constructor() {
    super('Authentication required');
    this.name = 'AuthRequiredError';
  }
}

async function parseJsonSafe(res: Response): Promise<unknown> {
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Fetches the server-stored state.
 * - Returns the stored SyncState, or null when the server has none yet
 *   (first device after setup migrates its local state up).
 * - Throws AuthRequiredError on 401, and a plain Error when no API is
 *   reachable (e.g. Vite dev server without Pages Functions) so the caller
 *   can fall back to localStorage mode.
 */
export async function fetchServerState(): Promise<SyncState | null> {
  const res = await fetch('/api/state');
  if (res.status === 401) throw new AuthRequiredError();
  const body = (await parseJsonSafe(res)) as { state?: SyncState | null } | null;
  if (!res.ok || !body || !('state' in body)) {
    throw new Error(`Server state unavailable (HTTP ${res.status})`);
  }
  return body.state ?? null;
}

export async function saveServerState(state: SyncState): Promise<void> {
  const res = await fetch('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
  });
  if (res.status === 401) throw new AuthRequiredError();
  if (!res.ok) throw new Error(`Failed to save to server (HTTP ${res.status})`);
}

/** Returns true on success; throws AuthRequiredError for a wrong password. */
export async function login(password: string): Promise<void> {
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (res.status === 401) throw new AuthRequiredError();
  if (!res.ok) throw new Error(`Login failed (HTTP ${res.status})`);
}

export interface SheetCardsResult {
  cards: BudgetTransaction[];
  fetchedAt: string;
}

/**
 * Fetches uncategorized Checking rows from Google Sheets (the queue source
 * in sheet mode). Throws AuthRequiredError on 401; other errors (e.g.
 * Sheets not configured, 500/502) throw a plain Error with the server
 * message so callers can fall back to the legacy D1-blob mode.
 */
export async function fetchSheetCards(): Promise<SheetCardsResult> {
  const res = await fetch('/api/sheet-cards');
  if (res.status === 401) throw new AuthRequiredError();
  const body = (await parseJsonSafe(res)) as
    | { cards?: BudgetTransaction[]; fetchedAt?: string; error?: string }
    | null;
  if (!res.ok || !body || !Array.isArray(body.cards)) {
    throw new Error(body?.error || `Sheet cards unavailable (HTTP ${res.status})`);
  }
  return { cards: body.cards, fetchedAt: body.fetchedAt ?? new Date().toISOString() };
}

export interface CategorizeSheetCardInput {
  rowNumber: number;
  categoryId: string;
  note?: string;
  expected: { date: string; amountCents: number; description: string };
}

/** Writes the category (A:E) — and optional note (L) — for one sheet row. */
export async function categorizeSheetCard(input: CategorizeSheetCardInput): Promise<void> {
  const res = await fetch('/api/sheet-categorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (res.status === 401) throw new AuthRequiredError();
  if (!res.ok) {
    const body = (await parseJsonSafe(res)) as { error?: string } | null;
    throw new Error(body?.error || `Failed to update Google Sheet (HTTP ${res.status})`);
  }
}

export interface SheetSplitResult {
  rowNumberUsed: number;
  /** First inserted row number in the sheet (parts 2+), when applicable. */
  startRow?: number;
  appendedParts: number;
  splitId?: string;
}

/** Splits one sheet row: part 1 stays on the row, parts 2+ are appended. */
export async function splitSheetCard(input: {
  rowNumber: number;
  parts: Array<{ amountCents: number; categoryId: string; note?: string }>;
  expected: { date: string; amountCents: number; description: string };
}): Promise<SheetSplitResult> {
  const res = await fetch('/api/sheet-split', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (res.status === 401) throw new AuthRequiredError();
  const body = (await parseJsonSafe(res)) as
    | { rowNumberUsed?: number; startRow?: number; appendedParts?: number; splitId?: string; error?: string }
    | null;
  if (!res.ok) {
    throw new Error(body?.error || `Failed to split in Google Sheet (HTTP ${res.status})`);
  }
  return {
    rowNumberUsed: body?.rowNumberUsed ?? input.rowNumber,
    startRow: body?.startRow,
    appendedParts: body?.appendedParts ?? Math.max(0, input.parts.length - 1),
    splitId: body?.splitId,
  };
}

/** Fetches the Budget Sheet - Master snapshot; pass year+month to compute that month from Checking. */
export async function fetchBudgetView(year?: number, month?: number): Promise<BudgetViewData> {
  const query =
    year !== undefined && month !== undefined ? `?year=${year}&month=${month}` : '';
  const res = await fetch(`/api/budget-view${query}`);
  if (res.status === 401) throw new AuthRequiredError();
  const body = (await parseJsonSafe(res)) as { budget?: BudgetViewData; error?: string } | null;
  if (!res.ok || !body?.budget) {
    throw new Error(body?.error || `Budget view unavailable (HTTP ${res.status})`);
  }
  return body.budget;
}

/** Appends categorized, not-yet-exported rows to Google Sheets. Returns rows appended. */
export async function appendToSheet(): Promise<number> {
  const res = await fetch('/api/sheet-append', { method: 'POST' });
  if (res.status === 401) throw new AuthRequiredError();
  const body = (await parseJsonSafe(res)) as { appended?: number; error?: string } | null;
  if (!res.ok) {
    throw new Error(body?.error || `Append to Sheet failed (HTTP ${res.status})`);
  }
  return body?.appended ?? 0;
}

export async function logout(): Promise<void> {
  await fetch('/api/logout', { method: 'POST' }).catch(() => undefined);
}
