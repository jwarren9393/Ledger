# Ledger — Architecture (living doc)

> Part of the living-docs set: [README](README.md) · [PROJECT_REFERENCE](PROJECT_REFERENCE.md) · [AGENTS](AGENTS.md) · [PRD](PRD.md) · this file. Update them together (rule in AGENTS.md).

## Stack
React 19 · TypeScript · Vite · Tailwind CSS v4 · Dexie (IndexedDB) · `vite-plugin-pwa` (Workbox, `injectManifest`) · `tesseract.js` (self-hosted) · date-fns · papaparse · Vitest.

No Ledger-run server. By default the only network requests are for the app's own static files. Two optional, user-configured exceptions: the BYOK vision API, and **cloud sync** to the owner's own `ledger-sync` Cloudflare Worker + R2 bucket (see "Cloud sync" below). Hosting: Cloudflare Workers Static Assets (`wrangler.toml`).

## Layout
```
src/
  db/          types.ts (schema types) · db.ts (Dexie, updatedAt hooks, deleteRecord) · seed.ts (sample data)
  lib/         money · dates · finance (burn/cashflow) · reminders · actions (mark paid/cancelled)
               parser (receipt text) · ocr · vision (BYOK) · backup (JSON) · csv · notify
  sync/        snapshot · merge · sanitize · envelope (AES-GCM) · httpTransport · syncEngine · syncService
               config/configStore · errors · useAutoSync            (page-only; the service worker never syncs)
worker/        sync-worker.js · wrangler.toml · allowed-origins.local.example (+ gitignored .local) · fake-r2.js (tests)
  hooks/       usePlatform (install / online / storage) · useData (live queries, useLookups, useSetting)
  components/  Layout, StatusBits, TodayBanner, CancelDialog, SubscriptionForm, SubscriptionCard,
               TransactionForm, DeclineForm, ui (primitives), icons
  pages/       Dashboard · Trials · Active · Cancelled · Payments · Ledger · Alerts · Import · Settings · More
  sw.ts        custom service worker (precache, runtime cache, reminders, notification actions)
scripts/       generate-icons.mjs · copy-ocr-assets.mjs
public/        icons, favicon, ocr/ (generated, git-ignored)
```
`src/db`, `src/lib/{money,dates,finance,reminders,actions}` are **UI-free** so the service worker can import them.

## Data schema (Dexie / IndexedDB)

Authoritative types: [`src/db/types.ts`](src/db/types.ts). Store definitions: [`src/db/db.ts`](src/db/db.ts).

```ts
db.version(1).stores({            // frozen — never edit
  accounts:        'id, email',
  payment_methods: 'id, last4',
  subscriptions:   'id, status, kind, category, nextChargeDate, trialEndDate, paymentMethodId, accountId',
  transactions:    'id, date, type, subscriptionId',
  alerts:          'id, type, date, createdAt, paymentMethodId, &reminderKey',
  settings:        'key',
})
db.version(2).stores({            // v1 stores + tombstones (frozen too)
  tombstones:      'id, table, deletedAt',
}).upgrade(/* backfill updatedAt = createdAt (or 0) on accounts, cards, transactions, alerts */)
```
Every synced row carries `updatedAt` (epoch ms, set by Dexie `creating`/`updating` hooks). Deleting a synced row goes through `deleteRecord(table, id)`, which also writes a **tombstone** `{id:'table:rowId', table, rowId, deletedAt}` in the same transaction. Sync/restore/upgrade writes are flagged with `markSyncTransaction(tx)` so the hooks leave their timestamps alone and don't trigger "local edit" auto-sync. Reminder alert ids are deterministic (`reminder:<reminderKey>`) so two devices that both fire the same reminder converge on one row.

```mermaid
erDiagram
  accounts ||--o{ subscriptions : "login/email"
  payment_methods ||--o{ subscriptions : "card on file"
  subscriptions ||--o{ transactions : "bill_payment"
  payment_methods ||--o{ alerts : "decline"
  subscriptions ||--o{ alerts : "reminder / affected"
```

| Table | Purpose | Notable fields |
|---|---|---|
| `accounts` | Login emails | `email`, `label` |
| `payment_methods` | Cards on file (last 4 only) | `network`, `last4`, `expMonth`, `expYear` |
| `subscriptions` | Trials, paid subs, bills, cancelled — one table, `status` discriminates | `status: trial\|active\|cancelled`, `costCents`, `taxCents`, `cadence`, `nextChargeDate`, `autopay`, `autopayDiscountCents`, `trialEndDate`, `autoConverts`, `cancelledOn`, `accessEndDate`, `platform`, `manageUrl`, `lineItems[]`, `notes` |
| `transactions` | One ledger: `income` · `expense` · `bill_payment` | `amountCents`, `date`, `recurring` |
| `alerts` | Card-decline log **and** reminder de-dup records | `type: decline\|reminder`, `reminderKey` (unique) |
| `tombstones` | Remembered deletions (sync) | `id = table:rowId`, `table`, `rowId`, `deletedAt` |
| `settings` | Key/value prefs (device-local, **never synced**) | notification hour, BYOK config (`vision`), sync config (`sync`), dismissed banners |

Design decisions
- **UUID string keys** → backups from two devices merge without id collisions.
- **Integer cents** for all money; dates are local `YYYY-MM-DD` strings (no UTC off-by-one at midnight).
- **One `subscriptions` table** for all lifecycle stages. Views are filtered queries; "Cancel" is a state transition that preserves history (no deletes).
- Trial `costCents/taxCents/cadence` hold the **post-trial** price; `autoConverts=false` promos therefore never contribute to burn.
- `bill_payment` transactions are history only and are **excluded** from monthly expense totals — the recurring commitment is already in the fixed-cost total, so counting both would double count.

## Money model (`lib/finance.ts`)
- `monthlyEquivalent(sub) = (cost + tax) × {monthly:1, quarterly:1/3, annual:1/12}`.
- **Currently billed** = Σ monthlyEquivalent over `status = active`, grouped by category.
- **Trial conversions** = Σ monthlyEquivalent over `status = trial && autoConverts`.
- **Cashflow (month M)** = income(M) − fixed − one-off expenses(M); **discretionary** = income(M) − fixed. Recurring income counts in every month on/after its start date.
- **What-If**: the page holds a `Set<id>` of toggled-off subscriptions in React state (never persisted); savings = Σ monthlyEquivalent of that set; annual = ×12.

## PWA & offline
- `vite-plugin-pwa` with `strategies: 'injectManifest'` and our own `src/sw.ts` (needed for notification actions + periodic sync, which `generateSW` can't express).
- Manifest generated by the plugin → `manifest.webmanifest` (standalone, `#09090b`, 192/512 any + maskable icons in `/public`, generated by `scripts/generate-icons.mjs`).
- **Precache**: all built JS/CSS/HTML/icons (`globPatterns`), SPA navigation fallback to `index.html`. `HashRouter` is used so deep links and notification clicks work on any static host with no rewrite rules.
- **Runtime cache**: `/ocr/*` (Tesseract worker, WASM core, language data) is `CacheFirst`. These ~14 MB assets are not precached; Settings → "Prepare OCR for offline" warms them once.
- Registration: `virtual:pwa-register` (`registerSW({ immediate: true })`) with `registerType: 'autoUpdate'`; the SW calls `skipWaiting()` + `clients.claim()`, so a new version takes over on the next load with no prompt (no "update available" toast).
- The SW is emitted as a single self-contained script (all deps inlined, no `import`/`export`), so the classic-type registration works. `self.__WB_MANIFEST` must remain a literal in `src/sw.ts` or the build fails.

## Reminders (`lib/reminders.ts`, `sw.ts`)
```
collectDue(subs, today)  -> items where dueDate - 1 day == today   (pure, unit-tested)
runReminderCheck(show)   -> collectDue -> skip if alerts.reminderKey exists -> show notification -> insert alert
```
Triggers: app launch · `visibilitychange` · hourly `setInterval` · SW `periodicsync` (tag `ledger-reminders`) · SW `message` (`CHECK_REMINDERS`).
Notification actions are handled in the SW (`notificationclick`) by calling the same `markPaid` / `markCancelled` functions on the same Dexie DB the UI uses; open windows re-render via Dexie live queries.
Strictness: the only date that can match is *tomorrow's due date*, so reminders are never early and never late; a missed day is simply skipped (see PRD §4).

## Smart intake
1. Input: dropped/pasted image **or** pasted text.
2. Image → `tesseract.js` (self-hosted worker/core/lang from `/ocr`) → text; or optional BYOK OpenAI-compatible vision call (`lib/vision.ts`).
3. `lib/parser.ts` (pure, unit-tested) extracts service, cost, cadence, dates, card last 4, email, URL with confidence-free heuristics.
4. Result pre-fills `SubscriptionForm`; nothing is saved until the user confirms.

## Cloud sync (optional)
```
 device A ─┐                     ┌─ ledger-sync Worker ── R2 object ledger-data.json
 device B ─┼─ HTTPS + Bearer ───▶│  GET/PUT /sync (ETag, If-Match / If-None-Match → 412), GET /ping
 device C ─┘                     └─ CORS allow-list, constant-time token check, 10 MB cap
```
- **Why a second Worker:** the static `ledger` Worker has no state and no secrets. `ledger-sync` holds the R2 binding and the `SYNC_TOKEN` secret, so the browser never sees an R2/Cloudflare credential — only the Worker URL and the shared token. (Same two-Worker shape as the owner's Boundless app.)
- **Model:** whole-snapshot. The cloud object is a normal Ledger JSON backup (+ tombstones), optionally wrapped in an AES-256-GCM envelope (PBKDF2-SHA256, 250k iterations) when the user sets a passphrase.
- **Round:** pull → decrypt → sanitize → merge into local Dexie in one transaction → if different from the cloud copy, conditional `PUT` with the ETag → on 412 loop (max 4). R2's `onlyIf` makes the compare-and-swap atomic, so concurrent devices can't silently overwrite each other.
- **Merge (`sync/merge.ts`, pure):** per-row last-writer-wins on `updatedAt` (tie → local); tombstones win when `deletedAt >= updatedAt`, a later edit revives; tombstones are table-scoped; `reminderKey` duplicates collapse. Idempotent, commutative.
- **Trust boundary:** cloud/backup data is treated as untrusted — `sync/sanitize.ts` rebuilds rows from a whitelist (http(s)-only URLs, enum clamping, `last4` must be 4 digits, unknown fields dropped, newer schema refused).
- **Triggers & concurrency:** launch, foreground (≥2 min), `online`, 20 s after local edits; single-flight per tab plus a `navigator.locks` lock across tabs. Dormant (no network at all) until enabled + configured. The service worker never syncs.
- **Not synced:** `settings` (notification hour, BYOK key, the sync config itself).
- **Module boundary:** `src/sync/*` and `lib/backup.ts` are page-only; the DB hooks in `db/db.ts` stay UI-free (they expose `onLocalChange` rather than importing sync).

## Backup / restore
- **JSON**: full snapshot of the five tables + tombstones (`BackupFile`, `schemaVersion` 2; v1 files still import). Restore = *Replace* (this device becomes the file; local-only rows get tombstones) or *Merge* (the sync merge rules). Secret settings (`vision`, `sync`) are neither exported nor imported. Import goes through the same sanitizer as cloud data.
- **CSV**: flat `subscriptions.csv` and `transactions.csv`; subscription CSV carries account email and card network/last4/expiry and re-links/creates them on import.
- `navigator.storage.persist()` is requested so the browser doesn't evict IndexedDB under storage pressure; Settings shows whether it was granted. **Backups remain the real safety net** (clearing site data or uninstalling on iOS can wipe IndexedDB).

## Security & privacy
Only card last 4 + expiry are stored — never full PANs/CVVs. The BYOK API key is stored in IndexedDB on-device and sent only to the endpoint the user configures; the UI warns that screenshots are sent to that provider when enabled. Default OCR path is 100% on-device. Sync token/passphrase stay on-device in `settings['sync']` (never backed up or synced); the Worker's `SYNC_TOKEN` is a Wrangler secret. Optional passphrase makes the cloud copy ciphertext-only.

## Testing
Vitest (60 tests) covers the pure logic (parser, finance, reminders strictness, date arithmetic, CSV round-trip, backup round-trip against `fake-indexeddb`) and sync: the real Worker script runs in-process against an in-memory R2 fake, and multi-device scenarios use per-device fake databases (`src/test/syncHarness.ts`). Build verification: `npm run build` must emit `dist/sw.js`, `dist/manifest.webmanifest` and a precache manifest.
