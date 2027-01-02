# K-bo Budget — Swipe to Categorize

Mobile-first iPhone web app for a household Google Sheet named **Master - Budget**. Swipe through new bank transactions, add optional notes (like *"groceries + paper towels"*), and copy rows formatted for the **`Checking`** tab columns.

This repository is a public template. Point it at your own Cloudflare Worker, D1 database, Google Sheet, and secrets. Operational details are in [ADMIN-GUIDE.md](ADMIN-GUIDE.md). The HTML version is [K-bo-Admin-Guide.html](K-bo-Admin-Guide.html).

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL shown in your terminal. To try it on an **iPhone** on the same Wi-Fi, open the **Network** URL shown by Vite (for example, `http://192.168.x.x:5173`) in Safari, then tap **Share → Add to Home Screen**.

## Swipe Controls

- **Swipe right (or tap Approve):** Accept the suggested category.
- **Swipe left (or tap Skip):** Skip for later.
- **Swipe up (or tap Category):** Search and pick any category from your **`key`** tab, plus add a note.
- **Undo button (top right):** Move the last transaction back to the top of the queue.
- **+ button (top right):** Import a real **bank CSV** (`Date, Amount, Description`) or add a transaction manually.

## Copying to Master - Budget

Open the **Sheet** tab at the bottom and tap **Copy for Sheets**. It copies your categorized rows formatted to match the **`Checking`** tab columns:

`Income | F-Expense | V-Expense | Debt | Savings | Month | Year | Date | ammount | Balance | Description`

## Server Mode (Cloudflare Worker + D1, password-gated)

The app can run **server-based**: the dataset is stored in a Cloudflare
D1 database behind a shared password, so the same queue appears on every
device that signs in (instead of living in one browser's localStorage).

- **How it works:** a Cloudflare Worker (`worker/index.ts`) serves the static
  app from `dist/` (assets binding) and dispatches `/api/*` to the handlers in
  `functions/`, which gate the API behind an HttpOnly signed session cookie
  issued after login with `APP_PASSWORD`. `GET/PUT /api/state` reads/writes
  the dataset as one JSON row in D1. The first unlocked device migrates its
  current local data to the server.
- **Without the API reachable** (plain `npm run dev`), the app automatically
  falls back to localStorage-only mode — nothing breaks for LAN testing.
- **Local server dev:** copy `.dev.vars.example` to `.dev.vars`, then
  `npm run dev:worker` (builds + runs the Worker with a local D1 on
  `http://localhost:8788`).

### Deploying (Git-connected Cloudflare Worker)

1. Push this repo to your GitHub repository (default branch `main`).
2. In the Cloudflare dashboard: **Workers & Pages → Create → connect the GitHub
   repo** to a Worker project. Pick a Worker name you control.
   Build command `npm run build`; leave the deploy command at its default
   `npx wrangler deploy` — `wrangler.toml` describes the Worker + static
   assets (`main = "worker/index.ts"`, `[assets] directory = "./dist"`).
3. **D1:** create a database (Storage & Databases → D1), put its ID in
   `wrangler.toml` in place of `REPLACE_WITH_YOUR_D1_DATABASE_ID`, then
   bind it in the project under **Settings → Bindings** with binding name `DB`.
   No SQL migration is needed — the API creates its table on first use.
4. **Secrets:** project **Settings → Variables and Secrets** (Production):
   `APP_PASSWORD` (the shared sign-in password) and `SESSION_SECRET` (any long random string).
   Add them as *secrets* (encrypted) rather than plain variables so their
   values stay hidden in the dashboard; both names must be present on the
   deployed project or login returns 500 “Server password is not configured”.
5. Deploy. Open the Worker URL from the Cloudflare dashboard, enter the password, and (optionally)
   Add to Home Screen on iPhone. Every `git push` rebuilds automatically.
   Note: after adding the D1 binding or secrets in the dashboard, redeploy
   (retry the latest deployment, or push any commit) so they take effect —
   the lock screen will keep rejecting logins until then.

### Google Sheets as source of truth (sheet-driven mode)

When Sheets credentials are configured, server mode reads the queue directly
from the `Checking` tab instead of the D1 blob: **every row from row 3 down
not yet marked `Y` in O (Swiped)** becomes a card — categorized or not, so
all spending gets a manual awareness pass (data from **F:K** — Month, Year,
Date, Amount, Balance, Description; display text is **L** Short description
when non-blank, else K; existing **M** Note rides along on the card). An
external agent can append bank transactions and auto-categorize
what it safely can; already-categorized rows arrive pre-filled.
Categorizing/swiping a card writes **A:E** (chosen category, overwriting any
existing), the optional note into **M**, and **`Y` into O**, re-verified by
date/amount/description at write time — F:K and the L/J formulas are never
touched. **Split** on a sheet card preserves the original bank row exactly
(amount/date/description untouched; its A:E cleared, split ID stamped in
**N**, `Y` in O) and **inserts** every part directly underneath it
(`insertDimension` with inherit-from-above, so dropdowns/formatting carry
over) with the same date/description, their own categories/amounts/notes,
J balance links (`=J<prev>`), O = `Y`, and the shared `split#######` ID in
**N** on every part. If Sheets is
not configured, the app falls back to the legacy D1-blob mode above.

In legacy blob mode the Sheet tab also shows **Append N to Google Sheet**:
the Worker authenticates with a *service account* (never a Google user password),
appends each categorized, not-yet-exported transaction as one `Checking` row
(filling J balance formulas `=J<prev>+I<row>`), then stamps `exportedAt` so
re-tapping never duplicates rows. Copy-for-Sheets TSV remains as a manual
fallback. One-time setup:

1. Google Cloud: create a project, enable the **Google Sheets API**, create a
   **service account**, and download its JSON key.
2. Share the `Master - Budget` spreadsheet with the service account email as **Editor**.
3. Load the key into Cloudflare as base64 (raw JSON is rejected by
   `wrangler secret bulk`): encode the key file, then
   `wrangler secret bulk` it as `GOOGLE_SERVICE_ACCOUNT_JSON_B64`.
   (A raw `GOOGLE_SERVICE_ACCOUNT_JSON` secret is also accepted by the code.)
4. `wrangler secret put SPREADSHEET_ID` with the ID from the sheet URL
   (`.../spreadsheets/d/<ID>/edit`). Optional: `SHEET_TAB_NAME` (default `Checking`).
5. Redeploy (push a commit), open the Sheet tab, tap append. Errors from
   Google (e.g. sheet not shared with the service account) surface as
   `502` with the API detail in the in-app message.

### Where real (uncategorized) cards come from

There is **no live bank connection**. Real transactions enter the swipe
queue two ways, via the **+** button: importing a bank CSV export
(`Date,Amount,Description`) or adding one manually. In server mode, imported
cards are saved to D1 and appear on all signed-in devices. In sheet mode,
cards come from unswiped `Checking` rows. A true Plaid bank sync
(fresh transactions arriving automatically) would be a later phase: it needs
a Plaid account and server-side token storage — the `sync.ts` engine already
implements Plaid's pending→posted and cursor semantics for that.

Edit `src/data/categories.ts` so each `sheetValue` matches your sheet `key` tab exactly.

## Tests & Build

```bash
npm test
npm run build
```

The test suite (`src/lib/sync.test.ts` and `src/lib/serverFunctions.test.ts`) verifies:
- Plaid sign-convention flipping (outflows become negative for `Checking`)
- Idempotent cursor sync (duplicate replays don't double-count)
- Pending → posted replacement (preserves your category & note)
- Removed transaction exclusion
- Exact `Checking` column mapping & bank CSV parsing
- Password gate, D1 state API, Worker routing, and mocked Google Sheets handlers

See [ADMIN-GUIDE.md](ADMIN-GUIDE.md) and the HTML guide [K-bo-Admin-Guide.html](K-bo-Admin-Guide.html) for architecture, data-flow diagrams, deploy, and rollback.
