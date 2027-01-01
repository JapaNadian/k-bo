# K-bo Budget — Admin Guide

Last verified: 2027-01-01

**Emergency procedures: see [section 1](#1-emergency).**

This guide is for a backup owner of a deployment built from this public template. It does not contain passwords, keys, or tokens. Setup steps are also in [README.md](README.md).

---

## 0. Quick card

Last verified: 2027-01-01

| Check | Healthy result |
|---|---|
| Open the deployed Worker URL | You see the lock screen titled **K-bo Budget**. |
| Sign in | You see **Swipe**, **Sheet**, and **Budget**. The subtitle shows **Google Sheet** when sheet mode is on. |
| Swipe queue | Cards come from the `Checking` tab. A card is a row from row 3 down that is not marked `Y` in column **O**. |
| Budget tab | Numbers match **Budget Sheet - Master** for the sheet month, or a calculated month when you use the arrows. |
| Sheet writes | After Approve, Split, or a category pick, the matching `Checking` row shows the new category and `Y` in **O**. |

**Daily**

1. Open the deployed Worker URL from the Cloudflare dashboard.
2. Sign in with the shared password. The password is stored as the Cloudflare secret `APP_PASSWORD`. Do not write it in this guide.
3. Clear the swipe queue, or confirm the queue is empty.
4. Open **Budget**. Confirm the month totals look complete.

**Who to call**

| Role | Who |
|---|---|
| Owner | The person who deployed this Worker |
| Backup owner | Name a backup owner for this deployment |
| Cloudflare account | Account that hosts the Worker |
| Google Cloud | Project that owns the Sheets service account |

---

## 1. Emergency

Last verified: 2027-01-01

### Stop new bank rows

1. Open the external job that writes to the budget spreadsheet, if you use one.
2. Pause or disable the job.
3. You see: no new `Checking` rows appear after the next scheduled run.

The app does not pull bank data. Stopping the external writer stops new bank rows.

### Lock the website

WARNING: A password change signs every device out after the next request that checks the session.

1. Open Cloudflare. Open the Worker for this app.
2. Open **Settings → Variables and Secrets**.
3. Replace secret `APP_PASSWORD` with a new value.
4. Replace secret `SESSION_SECRET` with a new long random string.
5. Redeploy the Worker (retry the latest deployment, or push a commit to the connected Git branch).
6. You see: the old password fails. Devices must sign in again.

### Stop sheet writes from the app

1. In Google Sheets, remove Editor access for the service account, or unshare the spreadsheet.
2. You see: swipe Approve and Split fail with a sheet error. The queue can still fail to load.

CAUTION: Do this only to stop writes. Restore Editor access before normal use.

### Roll back the website

1. Open the GitHub repository connected to the Worker.
2. Find the last known-good commit on the deploy branch.
3. Redeploy that commit from Cloudflare Workers Builds, or revert the bad commit and push.
4. You see: the site serves the older build. `[NOT TESTED]` this session.

### Restore sheet data

1. Open the Google Sheet **Master - Budget**.
2. Use **File → Version history**.
3. Restore the version from before the bad write.
4. You see: `Checking` and **Budget Sheet - Master** match that version.

The app has no separate backup of sheet rows in sheet mode. The Google Sheet is the record.

---

## 2. What this app does

Last verified: 2027-01-01

K-bo Budget is a household swipe-to-categorize app for the Google Sheet **Master - Budget**. A person reviews each new `Checking` row, assigns a category, and the app writes that category back to the sheet. The Budget tab then shows the month totals from the same sheet.

Users: household members who sign in with the shared password. One backup owner maintains Cloudflare, Google Cloud, and GitHub.

The app has no live bank connection. Bank rows can arrive in the sheet from an external job. This template does not include that job.

---

## 3. System map

Last verified: 2027-01-01

```mermaid
flowchart LR
  Bank[Bank / card activity]
  External[External row writer]
  Sheet[Google Sheet Master - Budget]
  Worker[Cloudflare Worker]
  D1[D1 database]
  Browser[Phone or computer browser]
  GitHub[GitHub repository]
  GCP[Google Cloud service account]

  Bank --> External
  External -->|append rows and some categories| Sheet
  Browser -->|HTTPS + password session| Worker
  Worker -->|Sheets API| Sheet
  GCP -->|JWT for Sheets API| Worker
  Worker -->|legacy blob only| D1
  GitHub -->|Workers Builds| Worker
```

Caption: Bank rows reach the sheet through an external writer. The app reads and writes the sheet. GitHub deploys the Worker.

| Component | Role |
|---|---|
| Google Sheet **Master - Budget** | Source of truth in sheet mode |
| Tab `Checking` | One row per bank line, plus split allocation rows |
| Tab `Budget Sheet - Master` | Month dashboard formulas |
| Tab `key` | Category names used by the sheet and the app list |
| External row writer | Optional job that appends bank rows. May fill A:E when confident |
| Cloudflare Worker | Serves the website and `/api/*` |
| D1 database | Legacy JSON blob. Not used when sheet mode works |
| Service account | Lets the Worker call Google Sheets. The spreadsheet must be shared with it as Editor |
| GitHub repository | Source for the Worker |

---

## 4. Data flow

Last verified: 2027-01-01

### 4.1 End-to-end flow

```mermaid
flowchart TD
  A[Bank line occurs] --> B[External row writer]
  B --> C[Append Checking row: F G H I K]
  C --> D[Copy J balance formula]
  D --> E[L short-description formula fills]
  E --> F{Writer confident?}
  F -->|yes| G[Write category in A:E]
  F -->|no| H[Leave A:E blank]
  G --> I[App loads rows where O is not Y]
  H --> I
  I --> J[Person swipes or picks a category]
  J --> K[App writes A:E, optional M, and O = Y]
  K --> L[Budget Sheet - Master SUMIFS / MAXIFS]
  L --> M[App Budget tab reads those totals]
```

Caption: The writer stores bank facts. The person confirms the category. Sheet formulas build the budget.

### 4.2 Who writes which columns

```mermaid
flowchart LR
  subgraph Checking["Checking tab columns"]
    AE[A:E category]
    FGHI[F G H I month year date amount]
    J[J balance formula]
    K[K raw description]
    L[L short description formula]
    M[M note]
    N[N split ID]
    O[O swiped Y]
  end

  Writer[External writer] --> FGHI
  Writer --> J
  Writer --> K
  Writer --> AE
  SheetFormulas[Sheet formulas] --> J
  SheetFormulas --> L
  App[K-bo app] --> AE
  App --> M
  App --> N
  App --> O
  Person[Person in Sheets] --> M
```

Caption: The app writes A:E, M, N, and O. It does not rewrite F:K, L, or J on an existing bank row.

### 4.3 App read path

```mermaid
sequenceDiagram
  participant Phone as Browser
  participant Worker as Cloudflare Worker
  participant Sheets as Google Sheets

  Phone->>Worker: POST /api/login
  Worker-->>Phone: Session cookie
  Phone->>Worker: GET /api/sheet-cards
  Worker->>Sheets: Read Checking A:O
  Sheets-->>Worker: All rows
  Worker-->>Phone: Rows 3+ where O is not Y
  Phone->>Worker: GET /api/budget-view
  Worker->>Sheets: Read Budget Sheet - Master and Checking
  Sheets-->>Worker: Displayed totals or source rows
  Worker-->>Phone: Budget JSON
```

Caption: After login, the app reads unswiped Checking rows and the Budget tab. It does not poll.

### 4.4 Approve / categorize write path

```mermaid
sequenceDiagram
  participant Phone as Browser
  participant Worker as Cloudflare Worker
  participant Sheets as Google Sheets

  Phone->>Worker: POST /api/sheet-categorize
  Worker->>Sheets: Read Checking A:O
  Worker->>Worker: Match date, amount, description
  alt Row already Y or changed
    Worker-->>Phone: HTTP 409
  else Match found
    Worker->>Sheets: Write A:E, optional M, O = Y
    Worker-->>Phone: ok
  end
```

Caption: Approve overwrites A:E, writes a note to M only when typed, and stamps O = Y.

### 4.5 Split write path

```mermaid
flowchart TD
  Card[Unswiped Checking row] --> Split[Person splits into 2 or more parts]
  Split --> Insert[Insert one new row per part under the original]
  Insert --> Orig[Original row: clear A:E, N = split ID, O = Y]
  Insert --> Parts[Each part row: own A:E and amount, same date and description, N = split ID, O = Y]
  Parts --> Bal[Part J formula = previous J so the bank balance is not counted twice]
```

Caption: The original bank amount stays on the original row. Allocation rows sit directly under it and share one split ID.

### 4.6 Fallback modes

```mermaid
flowchart TD
  Load[App load] --> Login{Session valid?}
  Login -->|no| Lock[Lock screen]
  Login -->|yes| Sheet{Sheet API works?}
  Sheet -->|yes| SheetMode[Sheet mode: Checking is the queue]
  Sheet -->|no| D1{D1 /api/state works?}
  D1 -->|yes| Blob[Legacy D1 blob mode]
  D1 -->|no| Local[localStorage + sample seed]
```

Caption: Production uses sheet mode. D1 and localStorage are fallbacks.

### 4.7 File and store examples

**`Checking` tab — raw example (fictional)**

| A Income | B F-Expense | C V-Expense | D Debt | E Savings | F Month | G Year | H Date | I ammount | J Balance | K Description | L Short description | M Note | N Split ID | O Swiped |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  | Food-Groceries |  |  | 1 | 2027 | 2027-01-01 | -42.50 | 1200.00 | PURCHASE GOOD EARTH FOODS | Good Earth Foods |  |  |  |

**As shown in the app**

- Card title: `Good Earth Foods` (column L if filled, else K)
- Amount: `-$42.50`
- Date: `2027-01-01`
- Pre-filled category: `Food-Groceries`

Source: the writer fills F, G, H, I, K. Sheet formulas write J and L. The writer or the app writes A:E.

**`Budget Sheet - Master` — raw example (fictional)**

- Control cells: `J1` = year, `K5` = month
- Income total cell `G11` shows a SUMIFS result such as `$3,200.00`

**As shown in the app**

- Budget tab header shows the month name and year
- Income, Fixed, Variable, Debt, Savings, and Cash Flow sections list the same labels and amounts

Source: sheet formulas when the Budget tab opens with no month change. The Worker recomputes from `Checking` when the person uses the month arrows. The app reads on open and on Refresh. It does not poll.

**D1 `app_state` (legacy)**

Raw example: one JSON object with `transactions`.

As shown in the app: the same cards as local review mode.

Source: the Worker, only in legacy blob mode. Not the sheet-mode record.

**Browser `localStorage` key `kbo_budget_sync_state_v1`**

Used only when the API is unreachable (plain Vite dev). Production sheet mode does not use it as the record.

---

## 5. Business rules

Last verified: 2027-01-01

| Rule | Who decided | Date | Where |
|---|---|---|---|
| Row 1 is headers. Row 2 is the opening-balance row. Cards start at row 3. | Template layout | 2026-12 | `functions/_lib/sheetRows.ts`, `functions/api/sheet-cards.ts` |
| Queue = rows 3+ where O is not `Y`, categorized or not. | Template | 2026-12-23 | `functions/api/sheet-cards.ts` |
| Display text = L if non-blank, else K. | Template | 2026-12 | `functions/_lib/sheetRows.ts` |
| Approve writes A:E, optional M, and O = Y. Does not touch F:K, L, or J. | Template | 2026-12-23 | `functions/api/sheet-categorize.ts` |
| Skip is session-only. Skip does not stamp Y. | Template | 2026-12 | `src/App.tsx` |
| Split keeps the original bank amount. Parts insert under the original. Parts share `split` + 7 digits in N. Part J carries balance forward. | Template | 2026-12 | `functions/api/sheet-split.ts` |
| Split parts must sum to the original amount and keep the same sign. | Template | 2026-12 | `functions/api/sheet-split.ts` |
| An external writer must not categorize rows that already have a split ID in N. | Template | 2026-12 | External writer rules |
| An external writer must not write or remove O. Y is the human check. | Template | 2026-12 | External writer rules |
| An external writer must not overwrite M notes. | Template | 2026-12 | External writer rules |
| Amount sign in Checking: outflow negative, inflow positive. | Template | 2026-12 | `src/lib/sync.ts` |
| Budget default view mirrors Budget Sheet - Master for J1/K5. Month arrows switch to calculated mode. | Template | 2026-12 | `functions/api/budget-view.ts` |
| Estimated Ending = average income of the previous 3 months + signed spending already recorded in the selected month. | Template | 2026-12 | `functions/api/budget-view.ts` |
| Debt payment in calculated mode uses the largest payment amount in that year (MAXIFS by year). | Template | 2026-12 | `functions/api/budget-view.ts` |
| Category `sheetValue` must match the `key` tab text exactly, including known sheet spellings. | Template | 2026-12 | `src/data/categories.ts` |
| Session cookie lasts 30 days. | Template | 2026-12 | `functions/_lib/auth.ts` |
| Two devices cannot stamp the same unswiped row twice. The second write gets HTTP 409. | Template | 2026-12 | `functions/api/sheet-categorize.ts` |

---

## 6. Glossary

Last verified: 2027-01-01

| Term | Meaning |
|---|---|
| App | K-bo Budget website |
| Checking | Google Sheet tab that holds bank rows |
| Budget Sheet - Master | Google Sheet tab that holds month totals |
| Card | One unswiped Checking row shown in the swipe queue |
| Swiped | Column O equals `Y`. The person checked that row in the app |
| Split ID | Column N value `split` plus 7 digits |
| Sheet mode | App reads and writes Google Sheets |
| Legacy blob mode | App stores one JSON dataset in D1 |
| Worker | Cloudflare Worker that hosts the app |
| Service account | Google identity the Worker uses for Sheets |
| External row writer | Optional job that appends bank rows to Checking |
| Lock screen | Password page shown before any budget data |

---

## 7. Routine tasks

Last verified: 2027-01-01

### Daily

1. Open the deployed Worker URL.
2. Sign in.
3. You see: the swipe queue or **Queue cleared!**
4. Swipe or categorize every card you can.
5. Open **Budget**.
6. You see: month totals for the sheet month.

### Weekly

1. Open **Master - Budget** → `Checking`.
2. Confirm new bank rows have dates, amounts, and descriptions.
3. Confirm an external writer did not stamp O = Y.
4. Open **Budget Sheet - Master**.
5. Confirm J1 and K5 show the month you want to review.

### Monthly

1. Set **Budget Sheet - Master** `J1` to the year and `K5` to the month.
2. Open the app **Budget** tab.
3. You see: totals for that month.
4. Scan Fixed due checkboxes on the sheet if you use them.
5. Confirm split groups still share one ID in column N.

### After a code change

1. Open a terminal in the repository folder.
2. `npm test`
3. You see: tests pass.
4. `npm run build`
5. You see: `dist/` builds.
6. Push the deploy branch.
7. You see: Cloudflare Workers Builds deploys the Worker.

---

## 8. Troubleshooting

Last verified: 2027-01-01

| Symptom | Likely cause | Check | Fix |
|---|---|---|---|
| Lock screen never appears; page stays on Loading | App JavaScript failed, or `/api/sheet-cards` hung | Browser console; Worker logs | Redeploy. Confirm the Worker name in Cloudflare. |
| Login returns 500 | `APP_PASSWORD` or `SESSION_SECRET` missing | `npx wrangler secret list` (names only) | Set both secrets. Redeploy. |
| Login returns 401 | Wrong password | Confirm the secret value in Cloudflare, not in chat | Enter the current `APP_PASSWORD`. |
| `/api/state` returns 401 before login | Normal | None | Sign in. |
| Queue empty but sheet has unswiped rows | Wrong spreadsheet, tab name, or sharing | Worker error text; sheet share list | Share the sheet with the service account as Editor. Confirm `SPREADSHEET_ID` and tab `Checking`. |
| Sheet error 502 | Google API rejected the call | Error detail in the app banner | Fix sharing, tab name, or service-account key. |
| Approve returns 409 | Row already swiped or changed | Refresh the queue. Check column O. | Refresh. Recheck the row in Sheets. |
| Category does not pre-fill | App category list does not match the sheet text | Compare `src/data/categories.ts` with the `key` tab | Make the texts match. |
| Budget tab empty or 502 | Budget tab name mismatch or Sheets read failed | Confirm tab name `Budget Sheet - Master` | Set `BUDGET_TAB_NAME` if the tab was renamed. |
| Split balance looks doubled | Part rows used `=Jprev+I` instead of carry-forward | Column J on the inserted rows | Part J must be `=J` of the previous row. |
| New bank rows never appear | External writer paused or failed | Writer history | Re-enable the writer. Confirm it writes `Checking`. |

---

## 9. Access and ownership

Last verified: 2027-01-01

| Item | Owner | Backup | Where the secret lives |
|---|---|---|---|
| Live Worker | Deployment owner | Backup owner | Cloudflare dashboard |
| Secret `APP_PASSWORD` | Deployment owner | Backup owner | Cloudflare secret. Value is not in this guide. |
| Secret `SESSION_SECRET` | Deployment owner | Backup owner | Cloudflare secret |
| Secret `GOOGLE_SERVICE_ACCOUNT_JSON_B64` | Deployment owner | Backup owner | Cloudflare secret. Local key file is a password-equivalent. |
| Secret `SPREADSHEET_ID` | Deployment owner | Backup owner | Cloudflare secret |
| Optional `SHEET_TAB_NAME` | Deployment owner | Backup owner | Cloudflare variable. Default `Checking`. |
| Optional `BUDGET_TAB_NAME` | Deployment owner | Backup owner | Cloudflare variable. Default `Budget Sheet - Master`. |
| D1 binding `DB` | Deployment owner | Backup owner | `wrangler.toml` placeholder and Cloudflare Bindings |
| Google Sheet **Master - Budget** | Deployment owner | Backup owner | Google Drive |
| Service account | Deployment owner | Backup owner | Google Cloud project for this deployment |
| GitHub repository | Repository owner | Backup owner | GitHub |

Never paste secret values into chat, the guide, or git.

---

## 10. Known limits and open questions

Last verified: 2027-01-01

- The app does not connect to a bank. If the external writer stops, new cards stop.
- Sheet mode is last-write-wins per row check. Two people can still race; the second write gets 409 if O is already Y.
- Legacy D1 blob mode is last-write-wins for the whole dataset.
- Local Vite mode seeds sample transactions. Production sheet mode does not show samples.
- Backup owner is not named in this template.
- Category names in `src/data/categories.ts` are a starter list. Match them to your sheet `key` tab.

Pending: name a backup owner for the deployment.

---

## 11. Hosting, idle behavior, deploy, rollback

Last verified: 2027-01-01

**Idle:** After the queue and budget load, the app does not poll. It does not run an endless animation. It fetches again on login, on **Refresh from Google Sheet**, on Budget open, and after a write.

**Page weight and memory:** `[NOT TESTED]` this session. No measured numbers.

**Hosting:** Cloudflare Worker. Static files from `dist/`. `/api/*` runs first (`wrangler.toml`).

**Deploy:** Push to the connected Git branch. Workers Builds runs `npm run build` and `npx wrangler deploy`. Replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` in `wrangler.toml` before the first production deploy.

**Rollback:** Redeploy a previous good commit. See section 1.

---

## 12. Change log

| Date | Author | Change |
|---|---|---|
| 2027-01-01 | Guide writer | Public template admin guide with system map and data-flow diagrams. Secrets omitted. |

---

## Cold-reader test

A new backup owner should be able to do these with only this guide:

1. Open the deployed Worker URL, sign in, and say whether the app is in Google Sheet mode.
2. Find one unswiped `Checking` row and name the columns the app will write when the person approves it.
3. Lock every device by rotating `APP_PASSWORD` and `SESSION_SECRET`, then redeploy.

---

## Items to fact-check

- `[NOT TESTED]` Sign-in, swipe, split, and Budget tab in this session
- `[NOT TESTED]` `npm test`, `npm run build`, deploy, and rollback in this session
- `[NOT TESTED]` Page weight and memory
- Pending: name a backup owner
