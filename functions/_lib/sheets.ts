// Google Sheets append via service-account credentials.
//
// Auth model: the Worker holds the service account key as a secret
// (GOOGLE_SERVICE_ACCOUNT_JSON_B64 — base64 of the key JSON, because
// `wrangler secret bulk` rejects JSON-in-JSON values; a raw
// GOOGLE_SERVICE_ACCOUNT_JSON secret is also accepted when present).
// We mint a short-lived OAuth token by signing a JWT (RS256) with the
// service account's private key using WebCrypto, exchange it at the token
// endpoint, then call sheets.googleapis.com. The spreadsheet must be
// shared with the service account email (Editor) — no user Google password
// is ever involved.

export interface ServiceAccountCredentials {
  clientEmail: string;
  privateKeyPem: string;
  tokenUri: string;
}

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export function decodeServiceAccountCredentials(env: any): ServiceAccountCredentials {
  let jsonText: string | null = null;
  if (typeof env?.GOOGLE_SERVICE_ACCOUNT_JSON_B64 === 'string' && env.GOOGLE_SERVICE_ACCOUNT_JSON_B64) {
    const binary = atob(env.GOOGLE_SERVICE_ACCOUNT_JSON_B64.replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    jsonText = new TextDecoder().decode(bytes);
  } else if (typeof env?.GOOGLE_SERVICE_ACCOUNT_JSON === 'string' && env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    jsonText = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  }
  if (!jsonText) {
    throw new Error('Google service account secret is not configured');
  }
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Google service account secret is malformed');
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('Google service account secret is missing required fields');
  }
  return {
    clientEmail: parsed.client_email,
    privateKeyPem: parsed.private_key,
    tokenUri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlOfText(text: string): string {
  return base64UrlEncode(new TextEncoder().encode(text));
}

function pemToDer(pem: string): Uint8Array {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s/g, '');
  const binary = atob(b64);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function getAccessToken(
  creds: ServiceAccountCredentials,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(creds.privateKeyPem).buffer as ArrayBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const header = base64UrlOfText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlOfText(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: SHEETS_SCOPE,
      aud: creds.tokenUri,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    })
  );
  const signingInput = `${header}.${claim}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const res = await fetch(creds.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Google token request failed (HTTP ${res.status})`);
  }
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error('Google token response had no access_token');
  return body.access_token;
}

/** Quotes a sheet/tab name for A1 notation: Checking -> 'Checking', Bob's -> 'Bob''s'. */
export function sheetRange(tabName: string, columns = 'A:K'): string {
  const escaped = tabName.replace(/'/g, "''");
  return `'${escaped}'!${columns}`;
}

export function sheetTabName(env: any): string {
  return typeof env?.SHEET_TAB_NAME === 'string' && env.SHEET_TAB_NAME ? env.SHEET_TAB_NAME : 'Checking';
}

async function sheetsApiFetch(env: any, path: string, init: RequestInit): Promise<any> {
  const spreadsheetId = env?.SPREADSHEET_ID;
  if (!spreadsheetId) {
    throw new Error('SPREADSHEET_ID is not configured');
  }
  const creds = decodeServiceAccountCredentials(env);
  const accessToken = await getAccessToken(creds);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(init.headers as Record<string, string> | undefined),
      },
    }
  );
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Google Sheets request failed (HTTP ${res.status}): ${detail}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

/** Reads a range (A1 notation without tab, e.g. "A:L") from a tab (default: configured Checking tab). */
export async function fetchSheetValues(
  env: any,
  range: string,
  tabName: string = sheetTabName(env)
): Promise<unknown[][]> {
  const fullRange = sheetRange(tabName, range);
  const body = await sheetsApiFetch(env, `/values/${encodeURIComponent(fullRange)}`, {
    method: 'GET',
  });
  return (body.values as unknown[][] | undefined) ?? [];
}

/** Writes values to an exact range (A1 notation without tab, e.g. "A3:E3"). */
export async function updateSheetValues(
  env: any,
  range: string,
  values: unknown[][],
  valueInputOption: 'RAW' | 'USER_ENTERED' = 'RAW'
): Promise<void> {
  const fullRange = sheetRange(sheetTabName(env), range);
  await sheetsApiFetch(
    env,
    `/values/${encodeURIComponent(fullRange)}?valueInputOption=${valueInputOption}`,
    { method: 'PUT', body: JSON.stringify({ values }) }
  );
}

/** Writes multiple ranges in one batchUpdate call (single request). */
export async function batchUpdateSheetValues(
  env: any,
  updates: Array<{ range: string; values: unknown[][] }>,
  valueInputOption: 'RAW' | 'USER_ENTERED' = 'RAW'
): Promise<void> {
  const tab = sheetTabName(env);
  await sheetsApiFetch(env, `/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption,
      data: updates.map((u) => ({ range: sheetRange(tab, u.range), values: u.values })),
    }),
  });
}

/** Resolves a tab title to its numeric sheetId (needed for insertDimension). */
export async function getSheetId(env: any, tabName: string): Promise<number> {
  const body = await sheetsApiFetch(
    env,
    `?fields=sheets(properties(title,sheetId))`,
    { method: 'GET' }
  );
  const sheets = (body?.sheets as Array<{ properties?: { title?: string; sheetId?: number } }>) ?? [];
  const found = sheets.find((s) => s.properties?.title === tabName);
  if (!found || typeof found.properties?.sheetId !== 'number') {
    throw new Error(`Sheet tab not found: ${tabName}`);
  }
  return found.properties.sheetId;
}

/** Runs a spreadsheets.batchUpdate (e.g. insertDimension requests). */
export async function spreadsheetsBatchUpdate(env: any, requests: unknown[]): Promise<void> {
  await sheetsApiFetch(env, ':batchUpdate', {
    method: 'POST',
    body: JSON.stringify({ requests }),
  });
}

/**
 * Appends rows at the end of the configured tab. Returns the updated range
 * reported by Google (e.g. "'Checking'!A101:K102") so callers can fill
 * per-row formulas such as Balance in column J.
 */
export async function appendRowsToSheet(
  env: any,
  values: string[][],
  tabName?: string
): Promise<string> {
  const range = sheetRange(tabName ?? sheetTabName(env));
  const body = await sheetsApiFetch(
    env,
    `/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values }) }
  );
  return (body?.updates?.updatedRange as string | undefined) ?? '';
}
