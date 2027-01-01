import { jsonResponse } from '../_lib/auth';

// The whole household dataset lives as one JSON blob in D1 (single row).
// The SPA already treats SyncState as its unit of persistence, so this is a
// drop-in server replacement for localStorage: phone and laptop load the
// same state, and every change saves back (last-write-wins per save).
// Fine for one household; revisit with per-transaction endpoints if
// simultaneous multi-device editing ever becomes a problem.

export async function ensureTable(db: any): Promise<void> {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated_at TEXT NOT NULL)'
    )
    .run();
}

/** Loads the stored SyncState object, or null when D1 has none / it's corrupt. */
export async function loadStateFromDb(db: any): Promise<Record<string, any> | null> {
  await ensureTable(db);
  const row = await db.prepare('SELECT json FROM app_state WHERE id = 1').first();
  if (!row) return null;
  try {
    return JSON.parse(row.json as string) as Record<string, any>;
  } catch {
    return null;
  }
}

export async function saveStateToDb(db: any, state: unknown): Promise<void> {
  await ensureTable(db);
  await db
    .prepare(
      'INSERT INTO app_state (id, json, updated_at) VALUES (1, ?1, ?2) ON CONFLICT(id) DO UPDATE SET json = ?1, updated_at = ?2'
    )
    .bind(JSON.stringify(state), new Date().toISOString())
    .run();
}

export async function onRequestGet(context: any): Promise<Response> {
  const { env } = context;
  if (!env.DB) return jsonResponse({ error: 'Database is not configured' }, 500);
  return jsonResponse({ state: await loadStateFromDb(env.DB) });
}

export async function onRequestPut(context: any): Promise<Response> {
  const { request, env } = context;
  if (!env.DB) return jsonResponse({ error: 'Database is not configured' }, 500);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }
  const candidate = body as { transactions?: unknown } | null;
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    typeof candidate.transactions !== 'object' ||
    candidate.transactions === null ||
    Array.isArray(candidate.transactions)
  ) {
    return jsonResponse({ error: 'Expected a SyncState object with a transactions record' }, 400);
  }
  await saveStateToDb(env.DB, candidate);
  return jsonResponse({ ok: true });
}
