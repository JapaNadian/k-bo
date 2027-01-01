import { describe, expect, it, vi } from 'vitest';
import worker from '../../worker/index';
import { decodeServiceAccountCredentials, sheetRange } from '../../functions/_lib/sheets';
import { onRequestPost as sheetAppendPost } from '../../functions/api/sheet-append';
import { onRequestGet as sheetCardsGet } from '../../functions/api/sheet-cards';
import { onRequestPost as sheetCategorizePost } from '../../functions/api/sheet-categorize';
import { onRequestPost as sheetSplitPost } from '../../functions/api/sheet-split';
import { onRequestGet as budgetViewGet } from '../../functions/api/budget-view';
import { onRequest as middleware } from '../../functions/_middleware';
import { onRequestPost as loginPost } from '../../functions/api/login';
import { onRequestGet as stateGet, onRequestPut as statePut } from '../../functions/api/state';

/**
 * Exercises the real Pages Functions handlers (middleware -> login -> state)
 * with a fake D1 that implements the prepare/bind/run/first surface the
 * handlers use. Cloudflare routing/bundling is covered separately by
 * `wrangler pages dev` compiling the worker successfully.
 */
class FakeD1 {
  storedJson: string | null = null;

  prepare(sql: string): FakeStmt {
    return new FakeStmt(this, sql);
  }
}

class FakeStmt {
  private args: unknown[] = [];
  constructor(
    private db: FakeD1,
    private sql: string
  ) {}
  bind(...args: unknown[]): FakeStmt {
    this.args = args;
    return this;
  }
  async run(): Promise<unknown> {
    if (this.sql.includes('INSERT INTO app_state')) {
      this.db.storedJson = this.args[0] as string;
    }
    return {};
  }
  async first(): Promise<{ json: string } | null> {
    if (this.sql.includes('SELECT json')) {
      return this.db.storedJson ? { json: this.db.storedJson } : null;
    }
    return null;
  }
}

function makeEnv(db: FakeD1) {
  return { APP_PASSWORD: 'testpw123', SESSION_SECRET: 'test-secret', DB: db };
}

function ctx(request: Request, env: ReturnType<typeof makeEnv>, next?: () => Promise<Response>) {
  return {
    request,
    env,
    data: {},
    next: next ?? (async () => new Response(JSON.stringify({ via: 'next' }), { status: 200 })),
  };
}

async function loginAndGetCookie(db: FakeD1): Promise<string> {
  const env = makeEnv(db);
  const res = await loginPost(
    ctx(
      new Request('http://localhost/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'testpw123' }),
      }),
      env
    )
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('Set-Cookie') ?? '';
  return setCookie.split(';')[0]; // kbo_session=<token>
}

const sampleState = {
  cursor: 'c1',
  transactions: {
    txn_1: {
      externalId: 'txn_1',
      accountId: 'acc_1',
      merchant: 'SMOKE TEST',
      description: 'SMOKE TEST',
      amountCents: -1234,
      date: '2026-12-21',
      status: 'posted',
      reviewStatus: 'categorized',
      suggestedCategoryId: null,
      categoryId: null,
      note: '',
      source: 'manual',
      updatedAt: '2026-12-23T00:00:00Z',
    },
  },
  lastSyncedAt: null,
};

describe('server password gate + D1 state API', () => {
  it('rejects wrong passwords and issues no cookie', async () => {
    const db = new FakeD1();
    const res = await loginPost(
      ctx(
        new Request('http://localhost/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'wrong' }),
        }),
        makeEnv(db)
      )
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('middleware blocks /api/state without a session (401) but lets it through with one', async () => {
    const db = new FakeD1();
    const env = makeEnv(db);

    const blocked = await middleware(ctx(new Request('http://localhost/api/state'), env));
    expect(blocked.status).toBe(401);

    const cookie = await loginAndGetCookie(db);
    const allowed = await middleware(
      ctx(new Request('http://localhost/api/state', { headers: { Cookie: cookie } }), env)
    );
    expect(allowed.status).toBe(200);

    const tampered = await middleware(
      ctx(
        new Request('http://localhost/api/state', {
          headers: { Cookie: 'kbo_session=v1.9999999999.forged' },
        }),
        env
      )
    );
    expect(tampered.status).toBe(401);
  });

  it('round-trips state through PUT then GET, and rejects malformed state', async () => {
    const db = new FakeD1();
    const env = makeEnv(db);
    await loginAndGetCookie(db); // establishes nothing in DB; state starts empty

    const empty = await stateGet(ctx(new Request('http://localhost/api/state'), env));
    expect(await empty.json()).toEqual({ state: null });

    const bad = await statePut(
      ctx(
        new Request('http://localhost/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nope: 1 }),
        }),
        env
      )
    );
    expect(bad.status).toBe(400);

    const put = await statePut(
      ctx(
        new Request('http://localhost/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sampleState),
        }),
        env
      )
    );
    expect(put.status).toBe(200);

    const got = await stateGet(ctx(new Request('http://localhost/api/state'), env));
    const body = (await got.json()) as { state: typeof sampleState };
    expect(body.state.transactions['txn_1'].merchant).toBe('SMOKE TEST');
    expect(body.state.transactions['txn_1'].amountCents).toBe(-1234);
  });
});

describe('Worker entrypoint dispatch (worker/index.ts)', () => {
  function workerEnv(db: FakeD1) {
    return {
      ...makeEnv(db),
      ASSETS: { fetch: async () => new Response('asset-ok', { status: 200 }) },
    };
  }

  it('serves static assets for non-API paths and gates /api/*', async () => {
    const db = new FakeD1();
    const env = workerEnv(db);

    const assetRes = await worker.fetch(new Request('http://localhost/'), env);
    expect(assetRes.status).toBe(200);
    expect(await assetRes.text()).toBe('asset-ok');

    const blocked = await worker.fetch(new Request('http://localhost/api/state'), env);
    expect(blocked.status).toBe(401);
  });

  it('routes login -> cookie -> state PUT/GET through the worker', async () => {
    const db = new FakeD1();
    const env = workerEnv(db);

    const loginRes = await worker.fetch(
      new Request('http://localhost/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'testpw123' }),
      }),
      env
    );
    expect(loginRes.status).toBe(200);
    const cookie = (loginRes.headers.get('Set-Cookie') ?? '').split(';')[0];

    const putRes = await worker.fetch(
      new Request('http://localhost/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(sampleState),
      }),
      env
    );
    expect(putRes.status).toBe(200);

    const getRes = await worker.fetch(
      new Request('http://localhost/api/state', { headers: { Cookie: cookie } }),
      env
    );
    const body = (await getRes.json()) as { state: typeof sampleState };
    expect(body.state.transactions['txn_1'].merchant).toBe('SMOKE TEST');
  });
});

describe('Google Sheets append (service account)', () => {
  function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  async function makeSheetsEnv(db: FakeD1) {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([3]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify']
    );
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
    const b64 = bytesToBase64(der);
    const pem = [
      '-----BEGIN PRIVATE KEY-----',
      ...b64.match(/.{1,64}/g)!,
      '-----END PRIVATE KEY-----',
      '',
    ].join('\n');
    const credsJson = JSON.stringify({
      client_email: 'kbo@k-bo-sheets.iam.gserviceaccount.com',
      private_key: pem,
      token_uri: 'https://oauth2.googleapis.com/token',
    });
    return {
      ...makeEnv(db),
      SPREADSHEET_ID: 'sheet-123',
      GOOGLE_SERVICE_ACCOUNT_JSON_B64: bytesToBase64(new TextEncoder().encode(credsJson)),
    };
  }

  // Master - Budget Checking layout: A:E categories, F month, G year,
  // H date, I ammount, J balance, K description, L cleaned description/note.
  const SHEET_FIXTURE_ROWS: unknown[][] = [
    ['Income', 'F-Expense', 'V-Expense', 'Debt', 'Savings', 'Month', 'Year', 'Date', 'ammount', 'Balance', 'Description', 'Short description', 'Note', 'Split ID', 'Swiped'],
    ['', '', '', '', '', 1, 2026, '2026-01-01', '-1000.00', '1000.00', 'Opening balance', '', '', '', ''],
    ['', '', '', '', '', 12, 2026, '2026-12-22', '-84.37', '915.63', 'COSTCO WHSE #0487 OREM UT', '', '', '', ''],
    ['', '', '', '', '', 12, 2026, '12/21/2026', '-25.00', '890.63', 'Purchase Authorized xxxxxxxxxxxxxxxx DETAIL', 'CLEANED DETAIL', '', '', ''],
    ['', '', 'Food-Groceries', '', '', 12, 2026, '2026-12-20', '-10.00', '880.63', 'ALREADY CATEGORIZED', '', '', '', ''],
    // Split-source original: intact bank amount, blank A:E, split ID in N, Y in O — not a card.
    ['', '', '', '', '', 12, 2026, '2026-12-22', '-84.37', '915.63', 'COSTCO WHSE #0487 OREM UT', '', '', 'split1234567', 'Y'],
    ['', '', 'Food-Groceries', '', '', 12, 2026, '2026-12-19', '-7.77', '872.86', 'ALREADY SWIPED', '', '', '', 'Y'],
    [''],
  ];

  const BUDGET_FIXTURE_ROWS: unknown[][] = (() => {
    const rows = Array.from({ length: 49 }, () => Array(18).fill(''));
    const set = (r: number, c: number, v: unknown) => {
      rows[r - 1][c] = v;
    };
    set(1, 9, 2026); // J1 year
    set(5, 10, 12); // K5 month
    set(6, 0, 'Monthly Income (Net) 1');
    set(6, 1, 'Payroll');
    set(6, 6, '$2,000.00');
    set(11, 6, '$2,000.00');
    set(16, 0, 'Rent/Mortgage');
    set(16, 1, true);
    set(16, 5, '-500.00');
    set(49, 5, '-500.00');
    set(6, 8, 'Food-Groceries');
    set(6, 9, '-300.00');
    set(6, 11, '-250.00');
    set(6, 13, '-200.00');
    set(22, 9, '-300.00');
    set(22, 11, '-250.00');
    set(22, 13, '-200.00');
    set(23, 9, '-250.00');
    set(27, 8, 'Auto Loan 1');
    set(27, 9, '15th');
    set(27, 11, '-150.00');
    set(27, 13, '5%');
    set(27, 15, '$8,000.00');
    set(27, 17, 24);
    set(37, 11, '-150.00');
    set(41, 8, 'Savings');
    set(41, 11, '100.00');
    set(45, 11, '100.00');
    set(41, 15, '$2,000.00');
    set(42, 15, '500.00');
    set(43, 15, '300.00');
    set(44, 15, '150.00');
    set(45, 15, '100.00');
    set(46, 15, '950.00');
    set(48, 8, 'Keep emergency fund topped up.');
    return rows;
  })();

  function stubGoogleFetch() {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchMock = vi.fn(async (input: any, init: any = {}) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'ya29.test-token' }), { status: 200 });
      }
      if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
        if (init?.method === 'GET' && url.includes('fields=sheets')) {
          return new Response(
            JSON.stringify({ sheets: [{ properties: { title: 'Checking', sheetId: 42 } }] }),
            { status: 200 }
          );
        }
        if (init?.method === 'GET') {
          const values = url.includes('Budget')
            ? BUDGET_FIXTURE_ROWS
            : SHEET_FIXTURE_ROWS;
          return new Response(JSON.stringify({ values }), { status: 200 });
        }
        if (init?.method === 'PUT') {
          return new Response(JSON.stringify({ updatedCells: 1 }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ updates: { updatedRange: "'Checking'!A101:K102", updatedRows: 2 } }),
          { status: 200 }
        );
      }
      return new Response('unexpected url', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls, fetchMock };
  }

  const baseTxn = sampleState.transactions['txn_1'] as unknown as Record<string, unknown>;

  it('decodes base64 service-account credentials and escapes sheet ranges', () => {
    const credsJson = JSON.stringify({
      client_email: 'kbo@k-bo-sheets.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nMIIB\\n-----END PRIVATE KEY-----\\n',
    });
    const env = {
      GOOGLE_SERVICE_ACCOUNT_JSON_B64: bytesToBase64(new TextEncoder().encode(credsJson)),
    };
    expect(decodeServiceAccountCredentials(env).clientEmail).toBe(
      'kbo@k-bo-sheets.iam.gserviceaccount.com'
    );
    expect(sheetRange('Checking')).toBe("'Checking'!A:K");
    expect(sheetRange("Bob's")).toBe("'Bob''s'!A:K");
  });

  it('appends only unexported categorized rows once, then marks them exported', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    const { calls } = stubGoogleFetch();
    try {
      const state = {
        cursor: null,
        lastSyncedAt: null,
        transactions: {
          txn_1: { ...baseTxn, categoryId: 'v-expense:food-groceries' },
          txn_2: {
            ...baseTxn,
            externalId: 'txn_2',
            merchant: 'COSTCO',
            amountCents: -2500,
            date: '2026-12-20',
            categoryId: 'v-expense:food-groceries',
          },
          txn_old: {
            ...baseTxn,
            externalId: 'txn_old',
            exportedAt: '2026-12-20T00:00:00Z',
          },
          txn_skip: { ...baseTxn, externalId: 'txn_skip', reviewStatus: 'skipped' },
        },
      };
      await statePut(
        ctx(
          new Request('http://localhost/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(state),
          }),
          makeEnv(db)
        )
      );

      const res = await sheetAppendPost(
        ctx(new Request('http://localhost/api/sheet-append', { method: 'POST' }), env as any)
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, appended: 2 });

      const tokenCall = calls.find((c) => c.url.startsWith('https://oauth2.googleapis.com/token'))!;
      expect(tokenCall).toBeDefined();
      expect(String(tokenCall.init.body)).toContain('grant_type=');
      expect(String(tokenCall.init.body)).toContain('assertion=');

      const appendCall = calls.find((c) => c.url.startsWith('https://sheets.googleapis.com/'))!;
      expect(appendCall.url).toContain('/spreadsheets/sheet-123/values/');
      expect(appendCall.url).toContain(':append');
      expect(appendCall.init.headers.Authorization).toBe('Bearer ya29.test-token');
      const sentRows = JSON.parse(String(appendCall.init.body)).values as string[][];
      expect(sentRows).toHaveLength(2);
      // Chronological order: COSTCO (12/20) before SMOKE TEST (12/21)
      expect(sentRows[0][2]).toBe('Food-Groceries'); // V-Expense column
      expect(sentRows[0][8]).toBe('-25.00');
      expect(sentRows[1][8]).toBe('-12.34');

      const got = await stateGet(ctx(new Request('http://localhost/api/state'), makeEnv(db)));
      const body = (await got.json()) as { state: any };
      expect(body.state.transactions['txn_1'].exportedAt).toBeTruthy();
      expect(body.state.transactions['txn_2'].exportedAt).toBeTruthy();
      expect(body.state.transactions['txn_old'].exportedAt).toBe('2026-12-20T00:00:00Z');

      // Second tap: nothing new, no second Sheets append call.
      const appendsBefore = calls.filter((c) => c.url.startsWith('https://sheets.googleapis.com/')).length;
      const res2 = await sheetAppendPost(
        ctx(new Request('http://localhost/api/sheet-append', { method: 'POST' }), env as any)
      );
      expect(await res2.json()).toEqual({ ok: true, appended: 0 });
      expect(
        calls.filter((c) => c.url.startsWith('https://sheets.googleapis.com/')).length
      ).toBe(appendsBefore);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns 500 naming the missing config when SPREADSHEET_ID is absent', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    const { SPREADSHEET_ID: _omit, ...withoutId } = env;
    const res = await sheetAppendPost(
      ctx(new Request('http://localhost/api/sheet-append', { method: 'POST' }), withoutId as any)
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as any).error).toContain('SPREADSHEET_ID');
  });

  it('sheet-cards: returns all unswiped rows 3+ (categorized or not), L over K, parses dates/amounts', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    stubGoogleFetch();
    try {
      const res = await sheetCardsGet(ctx(new Request('http://localhost/api/sheet-cards'), env as any));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { cards: any[] };
      expect(body.cards).toHaveLength(3); // rows 3, 4 (blank) + 5 (categorized, not yet swiped)

      expect(body.cards[0]).toMatchObject({
        externalId: 'sheet:3',
        sheetRowNumber: 3,
        source: 'sheet',
        merchant: 'COSTCO WHSE #0487 OREM UT',
        description: 'COSTCO WHSE #0487 OREM UT',
        amountCents: -8437,
        date: '2026-12-22',
        suggestedCategoryId: null,
        categoryId: null,
        reviewStatus: 'unreviewed',
      });

      // Row 4: L non-blank wins for display; M/D/YYYY normalized to ISO.
      expect(body.cards[1]).toMatchObject({
        externalId: 'sheet:4',
        merchant: 'CLEANED DETAIL',
        description: 'Purchase Authorized xxxxxxxxxxxxxxxx DETAIL',
        amountCents: -2500,
        date: '2026-12-21',
      });

      // Row 5: already categorized in A:E — still a card (awareness pass),
      // with its existing category pre-filled as the suggestion.
      expect(body.cards[2]).toMatchObject({
        externalId: 'sheet:5',
        merchant: 'ALREADY CATEGORIZED',
        categoryId: 'v-expense:food-groceries',
        suggestedCategoryId: 'v-expense:food-groceries',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sheet-categorize: writes A:E + note to M + O=Y in one batch, overwrites existing category, rejects swiped rows', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    const { calls } = stubGoogleFetch();
    const batchCalls = () => calls.filter((c) => c.url.includes('values:batchUpdate'));
    const batchData = (call: { init: any }) =>
      (JSON.parse(String(call.init.body)).data as Array<{ range: string; values: unknown[][] }>)
    try {
      const res = await sheetCategorizePost(
        ctx(
          new Request('http://localhost/api/sheet-categorize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rowNumber: 999, // stale: row moved — server must re-find by F:K match
              categoryId: 'v-expense:food-groceries',
              note: 'paper towels',
              expected: {
                date: '2026-12-22',
                amountCents: -8437,
                description: 'COSTCO WHSE #0487 OREM UT',
              },
            }),
          }),
          env as any
        )
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, rowNumberUsed: 3 });

      expect(batchCalls()).toHaveLength(1);
      const data0 = Object.fromEntries(batchData(batchCalls()[0]).map((d) => [d.range, d.values]));
      expect(data0["'Checking'!A3:E3"]).toEqual([['', '', 'Food-Groceries', '', '']]);
      expect(data0["'Checking'!M3"]).toEqual([['paper towels']]);
      expect(data0["'Checking'!O3"]).toEqual([['Y']]);

      // Already-categorized (not yet swiped) rows can be re-categorized:
      // A:E is overwritten with the new bucket and O stamped Y.
      const recategorize = await sheetCategorizePost(
        ctx(
          new Request('http://localhost/api/sheet-categorize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rowNumber: 5,
              categoryId: 'f-expense:rent-mortgage',
              expected: {
                date: '2026-12-20',
                amountCents: -1000,
                description: 'ALREADY CATEGORIZED',
              },
            }),
          }),
          env as any
        )
      );
      expect(recategorize.status).toBe(200);
      expect(batchCalls()).toHaveLength(2);
      const data1 = Object.fromEntries(batchData(batchCalls()[1]).map((d) => [d.range, d.values]));
      expect(data1["'Checking'!A5:E5"]).toEqual([['', 'Rent/Mortgage', '', '', '']]);
      expect(data1["'Checking'!O5"]).toEqual([['Y']]);

      // Already swiped (O = Y) -> 409, no writes.
      const conflict = await sheetCategorizePost(
        ctx(
          new Request('http://localhost/api/sheet-categorize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rowNumber: 7,
              categoryId: 'v-expense:food-groceries',
              expected: {
                date: '2026-12-19',
                amountCents: -777,
                description: 'ALREADY SWIPED',
              },
            }),
          }),
          env as any
        )
      );
      expect(conflict.status).toBe(409);
      expect(batchCalls()).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sheet-split: original preserved, all parts inserted underneath with split ID in M + J links', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    const { calls } = stubGoogleFetch();
    try {
      const res = await sheetSplitPost(
        ctx(
          new Request('http://localhost/api/sheet-split', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rowNumber: 3,
              parts: [
                { amountCents: -6000, categoryId: 'v-expense:food-groceries', note: 'food' },
                {
                  amountCents: -2437,
                  categoryId: 'v-expense:misc-home-personal',
                  note: 'paper towels',
                },
              ],
              expected: {
                date: '2026-12-22',
                amountCents: -8437,
                description: 'COSTCO WHSE #0487 OREM UT',
              },
            }),
          }),
          env as any
        )
      );
      expect(res.status).toBe(200);
      const splitBody = (await res.json()) as any;
      expect(splitBody).toMatchObject({
        ok: true,
        rowNumberUsed: 3,
        insertedParts: 2,
        appendedParts: 2,
        startRow: 4, // first inserted row, directly underneath the original
        formulasFilled: true,
      });
      expect(splitBody.splitId).toMatch(/^split\d{7}$/);

      // Insert-dimension request: two rows inserted after row 3, inheriting
      // formatting/data-validation from the row above.
      const insertCall = calls.find((c) => c.url.includes('/spreadsheets/sheet-123:batchUpdate'))!;
      expect(insertCall).toBeDefined();
      const insertReq = JSON.parse(String(insertCall.init.body)).requests[0].insertDimension;
      expect(insertReq.range).toMatchObject({
        sheetId: 42,
        dimension: 'ROWS',
        startIndex: 3,
        endIndex: 5,
      });
      expect(insertReq.inheritFromBefore).toBe(true);

      const batchCall = calls.find((c) => c.url.includes('values:batchUpdate'))!;
      const data = JSON.parse(String(batchCall.init.body)).data as Array<{
        range: string;
        values: unknown[][];
      }>;
      const byRange = Object.fromEntries(data.map((d) => [d.range, d.values]));
      // Original preserved: A:E cleared, split ID in N, Y in O — amount/L/M untouched.
      expect(byRange["'Checking'!A3:E3"]).toEqual([['', '', '', '', '']]);
      expect(byRange["'Checking'!N3"]).toEqual([[splitBody.splitId]]);
      expect(byRange["'Checking'!O3"]).toEqual([['Y']]);
      expect(byRange["'Checking'!I3"]).toBeUndefined();
      // Both parts inserted consecutively underneath (rows 4 and 5), notes in M, ID in N, Y in O.
      expect(byRange["'Checking'!A4:O4"]).toEqual([
        ['', '', 'Food-Groceries', '', '', 12, 2026, '2026-12-22', -60, '', 'COSTCO WHSE #0487 OREM UT', '', 'food', splitBody.splitId, 'Y'],
      ]);
      expect(byRange["'Checking'!A5:O5"]).toEqual([
        ['', '', 'Misc. Home/Personal', '', '', 12, 2026, '2026-12-22', -24.37, '', 'COSTCO WHSE #0487 OREM UT', '', 'paper towels', splitBody.splitId, 'Y'],
      ]);

      const jCall = calls.find(
        (c) => c.init?.method === 'PUT' && c.url.includes(encodeURIComponent("'Checking'!J4"))
      )!;
      expect(jCall).toBeDefined();
      expect(jCall.url).toContain('valueInputOption=USER_ENTERED');
      expect(JSON.parse(String(jCall.init.body)).values).toEqual([['=J3'], ['=J4']]);

      // Sum mismatch is rejected before any write.
      const batchCount = calls.filter((c) => c.url.includes('values:batchUpdate')).length;
      const bad = await sheetSplitPost(
        ctx(
          new Request('http://localhost/api/sheet-split', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              rowNumber: 3,
              parts: [
                { amountCents: -6000, categoryId: 'v-expense:food-groceries' },
                { amountCents: -1000, categoryId: 'v-expense:misc-home-personal' },
              ],
              expected: {
                date: '2026-12-22',
                amountCents: -8437,
                description: 'COSTCO WHSE #0487 OREM UT',
              },
            }),
          }),
          env as any
        )
      );
      expect(bad.status).toBe(400);
      expect(calls.filter((c) => c.url.includes('values:batchUpdate')).length).toBe(batchCount);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('budget-view: maps Budget Sheet - Master sections per handoff coordinates', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    stubGoogleFetch();
    try {
      const res = await budgetViewGet(
        ctx(new Request('http://localhost/api/budget-view'), env as any)
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { budget: any };
      const b = body.budget;
      expect(b.year).toBe('2026');
      expect(b.month).toBe('12');
      expect(b.income.rows[0]).toEqual({
        label: 'Monthly Income (Net) 1',
        description: 'Payroll',
        amount: '$2,000.00',
      });
      expect(b.income.total).toBe('$2,000.00');
      expect(b.fixed.rows[0]).toEqual({
        label: 'Rent/Mortgage',
        due: '1st–15th',
        amount: '-500.00',
      });
      expect(b.variable.rows[0]).toEqual({
        label: 'Food-Groceries',
        current: '-300.00',
        previous: '-250.00',
        twoMonthsAgo: '-200.00',
      });
      expect(b.variable.totals).toEqual({
        current: '-300.00',
        previous: '-250.00',
        twoMonthsAgo: '-200.00',
        average: '-250.00',
      });
      expect(b.debt.rows[0]).toMatchObject({
        account: 'Auto Loan 1',
        dueDate: '15th',
        payment: '-150.00',
        rate: '5%',
        totalOwed: '$8,000.00',
        monthsRemaining: '24',
      });
      expect(b.debt.totalMonthly).toBe('-150.00');
      expect(b.savings.rows[0]).toEqual({ label: 'Savings', amount: '100.00' });
      expect(b.cashFlow.remaining).toBe('950.00');
      expect(b.reflection).toBe('Keep emergency fund topped up.');
      // Forecast + drilldowns computed from the Checking fixture
      // (categorized lines: Food-Groceries -$10.00 and -$7.77 in Dec 2026,
      // swiped or not — budget sums count categorized rows regardless of O).
      expect(b.forecast).toEqual({
        estimatedIncome: '$0.00',
        estimatedIncomeWindow: 'Sep–Nov 2026',
        spendingSoFar: '$17.77',
        estimatedEnding: '-$17.77',
      });
      expect(b.drilldowns['variable:Food-Groceries']).toEqual([
        { date: '2026-12-19', description: 'ALREADY SWIPED', amount: '-$7.77', period: 'current' },
        { date: '2026-12-20', description: 'ALREADY CATEGORIZED', amount: '-$10.00', period: 'current' },
      ]);
      expect(b.trend).toHaveLength(6);
      expect(b.trend[0]).toMatchObject({ year: 2026, month: 7 });
      expect(b.trend[5]).toMatchObject({
        year: 2026,
        month: 12,
        label: 'Dec 2026',
        incomeCents: 0,
        fixedCents: 0,
        variableCents: 1777,
        debtCents: 0,
        savingsCents: 0,
        netCents: -1777,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('budget-view computed mode: ?year&month recomputes from Checking', async () => {
    const db = new FakeD1();
    const env = await makeSheetsEnv(db);
    stubGoogleFetch();
    try {
      const res = await budgetViewGet(
        ctx(new Request('http://localhost/api/budget-view?year=2026&month=11'), env as any)
      );
      expect(res.status).toBe(200);
      const b = ((await res.json()) as { budget: any }).budget;
      expect(b.mode).toBe('computed');
      expect(b.year).toBe('2026');
      expect(b.month).toBe('11');
      expect(b.income.rows[0].amount).toBe('$0.00');
      expect(b.fixed.rows[0]).toMatchObject({ label: 'Rent/Mortgage', amount: '$0.00' });
      expect(b.variable.rows[0]).toMatchObject({
        label: 'Food-Groceries',
        current: '$0.00',
        previous: '$0.00',
        twoMonthsAgo: '$0.00',
      });
      expect(b.debt.rows[0]).toMatchObject({
        account: 'Auto Loan 1',
        payment: '$0.00',
        totalOwed: '$8,000.00',
      });
      expect(b.cashFlow.remaining).toBe('$0.00');
      expect(b.forecast).toEqual({
        estimatedIncome: '$0.00',
        estimatedIncomeWindow: 'Aug–Oct 2026',
        spendingSoFar: '$0.00',
        estimatedEnding: '$0.00',
      });
      expect(b.trend).toHaveLength(6);
      expect(b.trend[0]).toMatchObject({ year: 2026, month: 6 });
      expect(b.trend[5]).toMatchObject({ year: 2026, month: 11, netCents: 0 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
