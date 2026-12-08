# Ledger — Project Reference

> **Purpose:** the single, exhaustive description of Ledger — what it is, how it looks, how every screen and rule behaves, how it is built, and where everything lives. Written so an AI (or a new developer) can be given only this file and know the whole app.
> **Living doc:** must be updated in the same change as any code change that alters behavior, UI, data, config or structure (see rule in [AGENTS.md](AGENTS.md)).
> Companion docs: [README](README.md) · [AGENTS](AGENTS.md) · [ARCHITECTURE](ARCHITECTURE.md) · [PRD](PRD.md).

Last verified against code: Ledger 1.0 + Cloudflare hosting + optional R2 cloud sync (Dexie schema v2). Status key used below: ✅ built and verified in a real browser · 🧪 built and covered by unit tests only · ⚠️ built but not verifiable in the dev environment (needs a real device/permission) — see §20.

---

## 1. What Ledger is

A **local-first, installable Progressive Web App** for personal finance, recurring-bill and subscription management. Single user, no accounts, **no backend of its own**, no telemetry. All data is in the browser's IndexedDB. Optionally (off by default) devices can be kept in step through the **owner's own** Cloudflare Worker + R2 bucket (§11.1) — still no Ledger-run server and no third-party service. It is **mobile-first** (bottom tab bar) and **desktop-responsive** (left sidebar), **dark-mode only**.

Core questions it answers:
1. What am I really paying per month — and what will I pay if I forget to cancel active trials?
2. What is due/renewing tomorrow, and on which card?
3. If a card declines, expires or is replaced, which subscriptions break?

Owner context: a single user with several cards (e.g. `Visa ••••0741`, `Mastercard ••••4508`), several account emails, and a mix of digital subscriptions, manual-pay bills (wireless, storage) and trials.

---

## 2. Tech stack & tooling

| Concern | Choice |
|---|---|
| UI | React 19, TypeScript (strict, `noUnusedLocals/Parameters`), function components + hooks |
| Build | Vite 8, `@vitejs/plugin-react`, Tailwind CSS v4 via `@tailwindcss/vite` (CSS-first config in `src/index.css`) |
| Routing | `react-router-dom` v7, **`HashRouter`** (no server rewrites; works on any static host and from notification clicks) |
| DB | Dexie 4 (IndexedDB) + `dexie-react-hooks` `useLiveQuery` for live-updating views |
| PWA | `vite-plugin-pwa` 2 with `strategies: 'injectManifest'`, custom `src/sw.ts`, Workbox 7 modules |
| OCR | `tesseract.js` 7, **self-hosted** worker/core/lang under `/ocr` |
| Dates | `date-fns` 4 |
| CSV | `papaparse` |
| Icons | `sharp` script rasterizes an SVG definition into PNGs |
| Hosting | Cloudflare **Workers Static Assets** (`wrangler.toml`, worker `ledger`) → `https://ledger.<your-account>.workers.dev`; cache rules in `public/_headers` |
| Cloud sync (optional) | Second Worker `ledger-sync` (`worker/sync-worker.js`, plain JS) + R2 bucket `ledger-sync`; client engine in `src/sync/` (see §11.1) |
| Tests | Vitest 5, `fake-indexeddb` (60 tests; the real sync Worker runs in-process over a fake R2 bucket) |
| Typecheck | `tsc --noEmit` (TypeScript 7) — part of `npm run build` |
| Package manager | npm |

Scripts (`package.json`): `dev` (`predev` copies OCR assets), `build` (`prebuild` copies OCR assets; then `tsc --noEmit && vite build`), `preview`, `test`, `typecheck`, `icons`, `ocr-assets`, `deploy:sync` (publishes `ledger-sync` with `ALLOWED_ORIGIN` from gitignored `worker/allowed-origins.local`). App deploy: `npx wrangler deploy` after `npm run build`.

Dev environment notes: Windows + PowerShell; quote paths when the project directory contains spaces. GitHub: public repo `jwarren9393/Ledger`, remote `origin`, branch `main`.

---

## 3. Visual design system

- **Theme:** dark only. `<html class="dark">`, `color-scheme: dark`, `<meta name="theme-color" content="#09090b">`. Page background `bg-zinc-950` (#09090b); text `zinc-100`.
- **Surfaces:** cards `rounded-xl border border-zinc-800 bg-zinc-900/70 p-4`; nested panels `bg-zinc-950/60`; inputs `bg-zinc-900 border-zinc-700`, emerald focus ring.
- **Accent:** emerald (`emerald-500` primary buttons with `text-zinc-950`, `emerald-400` for positive numbers/active nav).
- **Semantic colors:** amber = trials/warnings/manual payment; red = danger, urgent, declines, expired; violet = AutoPay-savings opportunity / bill-paid tag; sky = info (monthly-recurring tag, iOS install banner); zinc = neutral.
- **Typography:** system UI sans stack. Page titles `text-2xl font-bold`; numbers `tabular-nums`; big stats `text-2xl font-bold`; labels `text-xs uppercase tracking-wide text-zinc-400`.
- **Badges:** `rounded-full` pills with ring (`Badge` tones: zinc, emerald, amber, red, sky, violet).
- **Buttons:** `primary` (emerald), `secondary` (zinc-800 + ring), `ghost`, `danger` (red-950 + ring); sizes `sm`/`md`.
- **Responsive breakpoint:** Tailwind `md` (768 px).
  - **< md (mobile):** sticky top bar (logo, Install button if available, status pill) + fixed **bottom tab bar** with 5 tabs (Home, Trials, Active, Cards, More) honoring safe-area insets; content padded `pb-28`.
  - **≥ md (desktop):** sticky left **sidebar** (w-64) with all 9 destinations, Install button and status pill at the bottom; content centered `max-w-5xl`.
- **Modals:** bottom-sheet on mobile (`rounded-t-2xl`, max-height 92dvh), centered dialog on ≥ sm; backdrop click and Esc close; body scroll locked while open. Standard width `max-w-lg`; subscription form is `wide` (`max-w-2xl`).
- **Icons:** inline SVG set in `src/components/icons.tsx` (home, timer, repeat, archive, card, book, bell, scan, settings, more, plus, download, external, wifi, wifiOff, check, alert, trash, edit).
- **PWA icon art:** a green (`#34d399`) block "L" with three grey ruled lines on `#09090b`.

---

## 4. Navigation & routes

`HashRouter`; all pages render inside `Layout` (`<Outlet/>`). Heavy pages `Import` and `Settings` are `React.lazy` code-split.

| Route | Page | Sidebar label | Mobile tab |
|---|---|---|---|
| `#/` (and unknown paths) | Dashboard | Dashboard | Home |
| `#/trials` | Trials | Active Trials | Trials |
| `#/active` | Active | Subscriptions & Bills | Active |
| `#/cancelled` | Cancelled | Cancelled | via More |
| `#/payments` (+ `?card=<id>&email=<accountId>`) | Payments | Cards & Accounts | Cards |
| `#/ledger` | Ledger | Ledger | via More |
| `#/alerts` | Alerts | Decline Alerts | via More |
| `#/import` | Import | Import Receipt | via More |
| `#/settings` | Settings | Settings | via More |
| `#/more` | More | — | More (lists Cancelled, Ledger, Alerts, Import, Settings) |

Manifest shortcuts: `/#/trials` ("Active Trials") and `/#/import` ("Import Receipt").

**Persistent chrome shown above every page's content** (inside `<main>`): `IOSInstallBanner` (iOS non-standalone only) then `TodayBanner`.

---

## 5. Data model (IndexedDB database `ledger`, Dexie schema version 2)

Authoritative: `src/db/types.ts` (types), `src/db/db.ts` (stores). Rules: **UUID string primary keys** (`crypto.randomUUID`, fallback generator), **money = integer cents**, **dates = local `YYYY-MM-DD` strings**, timestamps = epoch ms.

```ts
accounts:        'id, email'
payment_methods: 'id, last4'
subscriptions:   'id, status, kind, category, nextChargeDate, trialEndDate, paymentMethodId, accountId'
transactions:    'id, date, type, subscriptionId'
alerts:          'id, type, date, createdAt, paymentMethodId, &reminderKey'   // reminderKey is UNIQUE
settings:        'key'
tombstones:      'id, table, deletedAt'                                       // added in v2 (sync)
```
(`version(1)` is frozen; `version(2)` repeats the v1 stores, adds `tombstones` and an `upgrade` that backfills `updatedAt = createdAt` on every synced row. `SCHEMA_VERSION = 2` in `types.ts`. Dexie stores the version ×10, so DevTools shows 20.)

### 5.1 Enumerations
- `Category`: `Digital Subscriptions`, `Housing / Storage`, `Mobile / Utilities`, `Insurance`, `Other`.
- `Platform`: `Stripe`, `Google Play / Payments`, `Apple`, `Direct merchant`, `App-only`.
- `CardNetwork`: `Visa`, `Mastercard`, `Amex`, `Discover`, `Debit`, `Other`.
- `Cadence`: `monthly | quarterly | annual`. `SubKind`: `subscription | bill`. `SubStatus`: `trial | active | cancelled`.
- `TransactionType`: `income | expense | bill_payment`. `AlertType`: `decline | reminder`. `ReminderKind`: `trial-end | renewal | manual-due`.

### 5.2 Tables
- **Every synced row** (Account, PaymentMethod, Subscription, Transaction, AlertEntry) carries `createdAt` and **`updatedAt`** (epoch ms; "last local edit"). `updatedAt` is stamped explicitly by writers **and** enforced by Dexie hooks in `db.ts` (`creating` fills it if missing, `updating` bumps it on every `update/put/modify`) — except in transactions flagged by `markSyncTransaction` (the sync engine, backup restore and the v2 upgrade), which keep the timestamps they compute.
- **Account** `{id, email, label?, notes?, createdAt, updatedAt}` — a login/email that owns subscriptions. Emails stored lowercased.
- **PaymentMethod** `{id, network, last4, expMonth?, expYear?(4-digit), nickname?, createdAt, updatedAt}` — **only last 4 and expiry** are ever stored.
- **Subscription** `{id, name, kind, category, status, costCents, taxCents, cadence, nextChargeDate?, autopay, autopayDiscountCents?, trialEndDate?, autoConverts?, cancelledOn?, accessEndDate?, accountId?, paymentMethodId?, platform, manageUrl?, lineItems?: {label, costCents}[], notes?, createdAt, updatedAt}`.
  - One table for all lifecycle stages; `status` discriminates. Cancelling is a state transition (history preserved).
  - **For trials**, `costCents/taxCents/cadence` are the **post-trial price**; `trialEndDate` is the end; `autoConverts=true` means it charges the card (and `nextChargeDate = trialEndDate`, `autopay=true`); `autoConverts=false` is a no-charge promo (`nextChargeDate` undefined).
  - `autopayDiscountCents` = monthly savings available if the user enrolls in AutoPay (only kept when `autopay=false`, non-trial, non-cancelled).
- **Transaction** `{id, type, description, amountCents (always positive), date, category?, recurring?, subscriptionId?, paymentMethodId?, createdAt, updatedAt}`.
  - `income` (`recurring:true` ⇒ counts in every month from `date`'s month onward), `expense` (one-off, counts in its own month), `bill_payment` (created by Mark Paid; history only).
- **AlertEntry** `{id, type, createdAt, updatedAt, date, …}`
  - decline: `paymentMethodId, subscriptionIds[], message?, resolved?`
  - reminder (also the de-dup record): `reminderKey` = `"<subId>:<dueDate>:<kind>"`, `reminderKind, subscriptionId, dueDate, message`. Its `id` is **deterministic** (`reminder:<reminderKey>`) so two synced devices that fire the same reminder create the *same* row (older rows keep their random ids; merge de-dupes by `reminderKey`).
- **Tombstone** `{id: "<table>:<rowId>", table, rowId, deletedAt}` — a remembered deletion for one of the five tables above, so a merge with another device can never resurrect it. Written by `deleteRecord()` / `deleteRecords()` in `db.ts` (the **only** correct way to delete a synced row), and by Replace-restore and Delete-all-data. Never garbage-collected (tiny).
- **Setting** `{key, value}` — device-local, **never synced** — keys in use: `notifyHour` (number 0–23, default 9), `vision` (`{enabled, baseUrl, model, apiKey}`), `sync` (`SyncConfig`, §11.1; holds the token/passphrase). `vision` and `sync` are the `SECRET_SETTINGS`: excluded from backups, ignored on restore, kept on Replace.

### 5.3 Other browser storage
- `localStorage['ledger.iosBannerDismissed']='1'` — iOS banner dismissed.
- `sessionStorage['ledger.bannerHidden']='<today>:<count>'` — Today/Tomorrow banner dismissed for this session until the item count changes.
- Cache Storage: `workbox-precache-v2-…` (app shell), `ocr-assets-v1` (OCR engine). Tesseract also keeps its own language cache in IndexedDB.

### 5.4 Schema changes
Never edit `version(1)` or `version(2)`. Add `this.version(n+1).stores({...}).upgrade(...)` (repeat all prior stores), bump `SCHEMA_VERSION` in `types.ts`, and keep backup import (`sanitizeSnapshot`) compatible with older backups; backups/cloud snapshots newer than the app's version are rejected. Upgrade callbacks must call `markSyncTransaction(tx)` if they set `updatedAt`, or the hooks overwrite it (a unit test caught this once). Verified in a real browser: an existing v1 database upgraded to v2 on the live site.

---

## 6. Business rules & formulas (`src/lib/finance.ts`, `dates.ts`, `money.ts`)

- **Charge** = `costCents + taxCents`.
- **Monthly equivalent** = `round(charge / {monthly:1, quarterly:3, annual:12})`.
- **Currently billed** = Σ monthly equivalent of `status === 'active'`; grouped by category (only categories with items shown, in enum order).
- **Upcoming trial conversions** = Σ monthly equivalent of `status === 'trial' && autoConverts`. Promos (`autoConverts=false`) contribute **0**.
- **Projected ("If you cancel nothing")** = billed + trial conversions. Annual = ×12.
- **AutoPay opportunity** = Σ `autopayDiscountCents` over active items with `autopay=false`; `manualCount` = number of active manual items.
- **What-If savings** = Σ monthly equivalent over toggled-off items that are active, or trials with `autoConverts`; annual = ×12. State is a React `Set<id>` only — never persisted.
- **Cashflow for month M (`YYYY-MM`)**:
  - income = Σ income txns where (`recurring` ? month(date) ≤ M : month(date) = M)
  - fixed = Σ monthly equivalent of active subscriptions
  - **discretionary = income − fixed**; one-off = Σ `expense` in M; **net = discretionary − one-off**; spent ratio = one-off / discretionary.
  - `bill_payment` rows are **excluded** from totals (already inside fixed; avoids double counting).
- **Card expiry** (`cardExpiry`): valid through the *end* of the printed month. `expired` if past; `soon` if ends within 60 days; `unknown` without expiry.
- **Date arithmetic:** `advanceByCadence` uses date-fns `addMonths` (clamps month-ends: Jan 31 → Feb 28, then continues from 28). Day diffs use `differenceInCalendarDays`. All "today" values are local-time.
- **Money parsing:** `parseMoney` strips non-numeric chars, returns integer cents or `undefined`. Display uses `Intl.NumberFormat('en-US', USD)`; `fmtMoneyShort` drops cents for |value| ≥ $1,000.

---

## 7. Lifecycle actions (`src/lib/actions.ts`, UI-free — also used by the service worker)

- **`markPaid(subId, today?)`** (ignores cancelled): in one Dexie transaction, adds a `bill_payment` transaction (`description "<name> payment"`, amount = charge, linked sub + card), and sets `nextChargeDate = advanceByCadence(base, cadence)` where `base` = `trialEndDate` for trials else `nextChargeDate` (fallback today). A **trial becomes `active`** (trial fields cleared) — used for "Converted & paid".
- **`defaultAccessEnd(sub)`**: trial → `trialEndDate`; else `nextChargeDate − 1 day` (never earlier than today); fallback today.
- **`markCancelled(subId, {accessEndDate?, cancelledOn?})`**: sets `status='cancelled'`, `cancelledOn` (default today), `accessEndDate` (default above), clears `nextChargeDate`. Idempotent for already-cancelled.
- **`reactivate(subId, nextChargeDate)`**: back to `active`, clears cancel fields. UI button "Resubscribed" uses `advanceByCadence(today)`.
- **`uid()`**: UUID generator.

---

## 8. Screens in detail

### 8.1 Layout chrome
- **Sidebar/top bar/bottom tabs** as in §3–4. Logo is `/favicon.svg` + "Ledger".
- **`StatusPill`** (`components/StatusBits.tsx`): `wifi` icon + "Online" (emerald) or "Offline" (amber) · "Stored on-device" (persistent storage granted) or "Back up often" (amber, best-effort). Tooltip shows full status and usage.
- **`InstallButton`**: emerald "Install App" button; renders only when the browser has offered `beforeinstallprompt` and the app is not already standalone.
- **`IOSInstallBanner`**: sky banner shown on iOS when not standalone. Safari: numbered steps (Share → Add to Home Screen → open from Home Screen, required for notifications). Other iOS browsers: "open in Safari" message. Dismissal persisted in localStorage.
- **`TodayBanner`** ✅: amber panel "Heads up — N items due soon" listing items due **Today** (red tag) and **Tomorrow** (amber tag) among trials/active items. Each row: name, kind label ("Trial ends" / "Renews" / "Bill due"), charge, hints ("pay manually", "will auto-charge"), and actions: **Mark Paid** (non-trials) or **Cancel page ↗** link (trials with a URL), plus **Mark Cancelled** (opens the CancelDialog). Live-updates from IndexedDB. Dismiss ✕ hides it for the session until the count changes.

### 8.2 Dashboard (`#/`) ✅
- Empty database ⇒ "Welcome to Ledger" empty state with buttons: Import a receipt, Add manually, **Load sample data**.
- Three stat cards: **Currently billed** (emerald, `$X/mo`, per-year hint), **Upcoming trial conversions** (amber, `+$X/mo`, "N trials will charge unless cancelled" / "No auto-converting trials"), **If you cancel nothing** (`$X/mo`, per-year).
- **Currently billed, by category** card: per-category row with amount, proportional emerald bar (relative to the largest category), list of item names; amber sub-panel "Upcoming trial conversions" listing each converting trial ("cancel before <date>", monthly cost); footer note "N manual bills aren't on AutoPay — enrolling could save $X/mo".
- **Cashflow · <Month>** card with **＋ Income** / **＋ Expense** buttons: rows Income, − Fixed recurring commitments, **Discretionary budget**, − One-off expenses, **Net cashflow / remaining** (red when negative); progress bar of discretionary spent (emerald → amber > 80% → red > 100%); hint to add recurring income when income is 0.
- **What-If savings simulator**: header + Reset; summary strip (New monthly burn "was $X", Saves/month, Saves/year; `aria-live`); list of every active item and trial (active sorted by monthly cost desc, then trials) each with a switch ("Keep <name>", on = kept). Trials get an amber "trial" badge; promos read "Free promo · no charge". Verified: toggling Verizon ($156.90) + Paramount+ ($7.99) ⇒ −$164.89/mo, −$1,979/yr.

### 8.3 Active Trials (`#/trials`) ✅ — view 1 of 4
- Header "Active Trials", subtitle "Sorted by end date. **$X/mo** starts billing if you cancel nothing." Button **＋ Add trial** (opens the subscription form preset to `status:'trial', autoConverts:true`).
- Cards sorted ascending by `trialEndDate`, 2-column grid on desktop.
- Each trial card (`SubscriptionCard`): name, badges (kind, category), price top-right (post-trial charge, "per month/quarter/year").
  - **Auto-converting:** prominent solid badge **`Cancel Before <Mon d>`** + relative text ("tomorrow", "in 6 days"). Badge is **red when ≤ 2 days left**, amber otherwise. Text: "Auto-converts to **$X/mo** on **<Card ••••1234>** — cancel first to avoid the charge."
  - **No-auto-charge promo:** grey badge `Promo ends <date>`; text "No auto-charge promo — it ends cleanly without billing. Regular price would be $X/mo."
  - Meta row: Login email, Platform, Card (card text links to `#/payments?card=<id>`).
  - Buttons: **Cancel / manage ↗** (opens `manageUrl` in a new tab with `rel="noopener noreferrer"`; hidden if no URL), **Mark Cancelled** (CancelDialog), **Converted & paid** (`markPaid` → becomes active), Edit, Delete (confirm).
- Empty state explains reminders.

### 8.4 Subscriptions & Bills (`#/active`) ✅ — view 2 of 4
- Subtitle: "**$X/mo** currently billed · N paid manually · up to $Y/mo AutoPay savings". Button **＋ Add**. Filter tabs **All / Manual / AutoPay**.
- Cards sorted by `nextChargeDate` ascending. Each shows: kind + category badges; green **Active** badge; **AutoPay** (emerald) or **Manual payment** (amber) badge, plus violet **"AutoPay saves $X/mo"** when a discount is recorded; "Next charge"/"Next due" `<date> (relative)` and "base $X + tax $Y"; itemized line list (label/amount rows); notes (whitespace preserved — multi-line); meta row (login, platform, card).
- Buttons: **✓ Mark Paid** (primary), **Manage / cancel ↗**, **Mark Cancelled**, Edit, Delete.

### 8.5 Cancelled & Past (`#/cancelled`) ✅ — view 3 of 4
- Summary card: **Saved per month** (Σ monthly equivalent of all cancelled, plus per-year and count) and **Kept so far (approx.)** = Σ monthly × (days since each access end ÷ 30.4375).
- Sorted by `cancelledOn` desc. Card text e.g. **"Cancelled Dec 3 — access until Jan 2, 2027, no further charges"**, then "Access ends in 30 days / tomorrow" or "Access ended" · "was $X/mo". Price shown struck-through, muted. Buttons: Provider page ↗, **Resubscribed**, Edit, Delete.

### 8.6 Cards & Accounts (`#/payments`) ✅ — view 4 of 4
- Header actions **＋ Email**, **＋ Card**.
- **Card tiles** (toggle buttons, `aria-pressed`): `Network ••••last4`, `exp MM/YY`, nickname, "N items · $X/mo" (non-cancelled; no-charge promos count 0), badges **Expired** (red), **Expires within 60 days** (amber), **Open decline** (red, if an unresolved decline exists). Clicking a tile toggles the `?card=<id>` filter.
- **Blast-radius panel** (when a card is selected): "If `Visa ••••0741` fails or is replaced… **N items affected · $X/mo at risk · first hit: <name> on <date>**"; note about manual bills; buttons **Log decline** (opens decline form preset to this card), **Edit card**, **Clear filter**.
- **Account email chips** filter by `?email=<accountId>`; **Show cancelled** checkbox (default off; includes cancelled rows dimmed).
- **Matrix:** desktop table (Service + status line, Account email/login, Billing platform, Card on file [clickable → filter; amber "No card set" if none], Charge) and mobile stacked list.
- **Account emails** list (label, count of active items, Filter/Edit). Card/Account modals support add/edit/delete; deleting a card/account **unlinks** it from subscriptions (does not delete them).
- Card form: network, last 4 (digits only, exactly 4), expiry `MM/YY`, nickname; warns never to enter full number/CVV.

### 8.7 Ledger (`#/ledger`) 🧪
- Month switcher (‹ Month ›, "This month"). Summary: Income, Fixed bills, One-off spend, Net (with discretionary hint). List of entries for the month, plus **carried recurring income** from earlier months ("since <date>", "monthly" badge). Bill payments show a violet "bill paid" tag, a muted amount, and a footnote that they don't reduce the budget twice. Each row: Edit, ✕ delete (confirm). Buttons ＋ Income, ＋ Expense.
- Transaction form: type (expense/income), description, amount (> 0), date, optional category (datalist suggestions), and for income a **Repeats every month** switch.

### 8.8 Decline Alerts (`#/alerts`) 🧪
- **＋ Log decline** opens the decline form: card (required), date, "What happened?", checklist of affected non-cancelled subscriptions (**defaults to everything on the chosen card**, re-defaults when the card changes; sub on the selected card are listed first and tagged), Resolved checkbox.
- Alert cards show card label, Open/Resolved badge, date, message, and amber chips of affected subscriptions; actions Mark resolved/Reopen, Edit, delete. Also lists up to 15 **recent reminders sent** ("<name> · <kind> — sent <date> for <due>").

### 8.9 Import (`#/import`) ✅
- Mode tabs: **Screenshot (on-device OCR)**, **Paste text**, and **Vision API** (only if enabled in Settings).
- Image intake: drag-drop onto the dashed zone, click "Choose image", or **paste from clipboard** (Ctrl/⌘+V anywhere on the page). Preview + Remove. Non-images are rejected.
- **Read screenshot** → progress bar with Tesseract status → recognized text (collapsible "Show recognized text") → parsed summary card "Found N of 7 key details" (service, price [+tax], cadence, next date, card, account email, manage URL; missing ones show "not found") with a **Review & add** button; the confirmation form also opens automatically.
- The confirmation form (§8.10) is pre-filled; nothing is saved until the user presses Add. After saving, navigates to `#/trials` (if trial) or `#/active`.
- Offline error: if OCR assets aren't cached and the device is offline, a message tells the user to use Settings → "Prepare OCR for offline" or paste text.

### 8.10 Subscription form (`components/SubscriptionForm.tsx`) ✅
Used for Add, Edit, Add trial and import confirmation.
- Fields: Service name; Type (Subscription / Recurring bill); Category; Status (Active / Free trial) — hidden when editing a cancelled item; **trial block** (Trial ends date, "Auto-converts to paid" switch); Base price (labelled "Price after trial" for trials), Tax/fees, Billed (monthly/quarterly/annual), Next charge/Next due date (active only); **AutoPay switch** ("AutoPay" / "Manual payment") and, when manual, "AutoPay discount available (per month)"; cancelled items show Cancelled on / Access until; Billing platform; Cancel/manage URL; Account email select (existing emails or **＋ New email…**); Card select (existing cards or **＋ New card…** with network/last 4/expiry); **Itemized lines** editor (label + cost, total shown, "Use as base price"); Notes (multi-line).
- Validation messages: name required; price valid (0 allowed for promos); trial end required for trials; next charge required for active; valid email for new account; exactly 4 digits for new card; expiry `MM/YY`; manage URL must start with http(s)://.
- Save logic (single Dexie transaction): creates or **re-uses** an account (by lowercased email) and card (by last4+network) — never duplicates. Trial ⇒ `autopay = autoConverts`, `nextChargeDate = trialEnd` only if auto-converting. Active ⇒ `trialEndDate/autoConverts` cleared.
- Import hints: `accountEmail` / `cardLast4` / `cardNetwork` that match an existing record preselect it (effect handles async lookup loading); otherwise the "＋ New" fields are pre-filled.

### 8.11 Cancel dialog (`components/CancelDialog.tsx`) ✅
"Mark <name> cancelled": explains savings; date inputs **Cancelled on** (today) and **Access until** (default per §7); live preview sentence "Cancelled Dec 3 — access until Dec 4, no further charges."; reminder to also cancel with the provider (Ledger only tracks it); Keep / Mark cancelled.

### 8.12 Settings (`#/settings`) 🧪 (UI renders ✅)
Sections, in order:
1. **Install app** — Installed badge / Install App button / iOS instructions / generic hint; Online and "Offline cache supported" badges.
2. **1-day-before reminders** — permission badge (granted/denied/default/unsupported); Enable notifications; (granted) Send test, **Check now** (runs the reminder check immediately); "Notify at" hour select (default 9:00 AM); honest explanation of platform limits.
3. **Backup & restore** — Export JSON backup; Subscriptions CSV; Transactions CSV; Restore from JSON… (opens a modal showing counts with **Merge** — "newest edit wins per item, items only on this device are kept" — vs **Replace** — "erase current data and use only this backup (with cloud sync on, other devices follow)" radio); Import subscriptions CSV…; Import transactions CSV…. Files > 25 MB rejected.
4. **Cloud sync (optional)** (`components/CloudSync.tsx`) ✅ — switch "Sync this device with the cloud"; status badge (On / Incomplete / Off) + "Last synced <time> · N items"; red `role="alert"` line "Last sync failed: …" when the last run errored; fields **Sync Worker URL**, **Sync token** (password input), **Encryption passphrase (optional)** (password input); buttons **Test connection** (calls `/ping`; "Connected. The cloud is empty…" / "…already holds data (N KB)" / a plain-language error), **Sync now** (disabled while off/running; shows "Syncing…"), **Forget settings…** (two-step: first click shows "Remove the address, token and passphrase from this device? (Cloud data stays.)" with **Yes, forget** / Cancel). Flipping the switch on validates the URL (https required, http only for localhost) and token, saves, and runs a sync immediately. Result text e.g. "Synced. 2 items updated here, 0 removed here." Full behavior in §11.1.
5. **Storage** — persistence badge, usage/quota, Request persistence.
6. **Offline screenshot reading** — **Prepare OCR for offline** (downloads/caches the engine by initializing a worker).
7. **Vision API (optional BYOK)** — enable switch; base URL (default `https://api.openai.com/v1`), model (default `gpt-4o-mini`), API key (password field). Warns screenshots are sent to that provider.
8. **Data** — Load sample data; **Delete all data** (confirm text warns that with cloud sync on the deletion spreads to other devices; clears the 5 data tables **and records tombstones for every row**, keeps settings).
Page subtitle: "Backup, optional cloud sync, notifications and app install. Settings are local to this device." Footer "Ledger 1.0 · local-first · no accounts · optional sync through your own Cloudflare Worker".
---

## 9. Reminder engine (strict 1-day-before)

Files: `lib/reminders.ts` (pure), `lib/reminderRunner.ts` (DB), `lib/notify.ts` (page), `src/sw.ts` (worker).

- **Due info:** trial with `trialEndDate` → kind `trial-end`; active with `nextChargeDate` → `renewal` if autopay else `manual-due`. Cancelled never.
- **`collectDue(subs, today)`** returns **only** items whose due date **equals tomorrow** ⇒ never early, never late. Unit-tested against yesterday/today/tomorrow/+2.
- **`runReminderCheck(show, canNotify, now)`**: returns 0 if notifications not permitted or local hour < `notifyHour`; loads trial/active subs; for each due item **inserts an `alerts` reminder row first** (unique `reminderKey`; on constraint error skip) then calls `show`. Insert-before-show prevents duplicate notifications from the page and the SW racing. Never re-fires for the same item+date; once the due date is "today" the item no longer matches (so missed reminders are skipped, not delivered late).
- **Notification content** (`buildNotification`): title/body by kind (e.g. "Trial ends tomorrow: X — Cancel before Dec 4 or you'll be charged $7.99 on Visa ••••0741." / "Bill due tomorrow: X — $156.90 due Dec 4 — not on AutoPay, pay manually." / "Renews tomorrow: X"). `tag` = reminderKey. **Actions:** trial-end → `Mark Cancelled` (+ `Cancel page` if URL); renewal/manual → `Mark Paid`, `Mark Cancelled`. `data = {subId, kind, dueDate, manageUrl, key}`.
- **Triggers:** app launch; `visibilitychange` → visible; hourly `setInterval` while open; SW `periodicsync` tag `ledger-reminders` (registered on permission grant, min interval 6 h; Chromium installed PWAs only); SW `message` `CHECK_REMINDERS`.
- **SW `notificationclick`:** `open-manage` → open URL; `paid`/`cancelled` → call `markPaid`/`markCancelled` against IndexedDB, then show a silent confirmation notification ("Marked paid — next due …" / "Marked cancelled — … Access until …"); body click → focus/open app at `#/trials` (trial-end) or `#/active`.
- **In-app Today/Tomorrow banner** (§8.1) is the guaranteed fallback.
- Platform limits: no exact-time wake without a server; iOS only for Home-Screen apps and no action buttons; Firefox lacks notification actions.

---

## 10. Smart intake internals

### 10.1 OCR (`lib/ocr.ts`)
- `prepareImage`: scales to width between 1400–2400 px, converts to grayscale, **inverts if average luminance < 110** (dark-mode screenshots), PNG blob.
- `createWorker('eng', 1, {workerPath, corePath, langPath, gzip:true})` with absolute same-origin URLs: `/ocr/worker.min.js`, `/ocr/core/` (LSTM cores `tesseract-core[-simd|-relaxedsimd]-lstm.wasm.js`), `/ocr/lang/eng.traineddata.gz` (`@tesseract.js-data/eng` `4.0.0_best_int`, ~2.9 MB). Assets are copied by `scripts/copy-ocr-assets.mjs` into git-ignored `public/ocr`. The SW runtime-caches `/ocr/*` (CacheFirst, `ocr-assets-v1`, max 12 entries).
- `warmOcr()` initializes then terminates a worker to force caching. Verified ✅: first run caches worker + core + lang; works with the server stopped (~1 s per screenshot).
- `tesseract.js` is dynamically imported (separate chunk).

### 10.2 Receipt parser (`lib/parser.ts`, pure, unit-tested)
`parseReceiptText(text, today)` → `ParsedReceipt {name, costCents, taxCents, cadence, nextChargeDate, trialEndDate, isTrial, autoConverts, cardLast4, cardNetwork, email, manageUrl, category, platform}` (only found keys present).
- **Service name:** known-merchant list (Netflix, Spotify, Hulu, Disney+, YouTube, iCloud, Apple, Google One, Adobe, Microsoft 365, Dropbox, ChatGPT, Cursor, GitHub, Amazon Prime, Paramount+, Peacock, Max, Notion, 1Password, NordVPN, Audible, Duolingo, Canva; carriers Verizon, T-Mobile, AT&T, Mint, Cricket → Mobile/Utilities; storage Public Storage, Extra Space, CubeSmart → Housing/Storage) → else "receipt/invoice from X", "Welcome to X", "Thanks for subscribing to X" → else first plausible short line.
- **Platform:** Google Play, App Store/iTunes/Apple, Stripe keywords; some merchants imply a platform.
- **Trial:** `free trial / trial period / trial ends…` ⇒ `isTrial`; `autoConverts` if text says will renew/charged/convert/auto-renew/then $ and not "no payment/charge/card".
- **Amounts:** per-line scan; tax lines (`tax|vat|gst`), subtotal/price lines, total/charged/billed lines. Preference: trial's post-trial price ("then $7.99", "after the free trial…") → subtotal (+tax) → total−tax → total → first other amount.
- **Cadence:** earliest keyword wins among annual/yearly/per year, quarterly, monthly/per month//mo.
- **Dates:** ISO, `Dec 3[, 2026]`, `3 Dec 2026`, `12/03/2026` (US month-first). Year-less dates roll to the next occurrence on/after (today − 30 days). **Label-anchored**: trial end (`trial ends`, `free until`, `cancel before`, `ends on`, `expires on`…) and renewal (`next billing/charge/payment`, `renews on`, `due on`, `billed on`…) take the nearest date within 45 chars after the label.
- **Card:** `ending in 1234`, `•••• 1234`, `Visa … 1234`; network from text. **Email:** prefers account holder over sender-like addresses (noreply, support, billing, receipts…). **URL:** first link containing cancel/manage/subscription/billing/membership/account.
- Output feeds `toDraft` (`pages/Import.tsx`) → `SubDraft`.

### 10.3 BYOK vision (`lib/vision.ts`)
OpenAI-compatible `POST {baseUrl}/chat/completions` with `response_format: json_object`, system prompt listing the JSON keys/enums, image as a JPEG data URL (≤1600 px). Output is **validated** field-by-field by `mapVisionJson` (types, enums, ISO dates, email/URL shapes). Config in `settings['vision']`; excluded from JSON backups. 🧪 (not exercised against a live API).

---

## 11. Backup, restore, CSV & cloud sync

- **JSON** (`lib/backup.ts`): `BackupFile {app:'ledger', schemaVersion (2), exportedAt, data:{accounts, payment_methods, subscriptions, transactions, alerts, tombstones?, settings?}}`; the `SECRET_SETTINGS` (`vision`, `sync`) are excluded from exports and **ignored on import** (a hand-edited file cannot repoint sync). `validateBackup` rejects non-Ledger files, missing tables, newer schema; then `sanitizeSnapshot` rebuilds every row from a whitelist (see §11.1) — v1 backups (no `updatedAt`/tombstones) still import (`updatedAt` falls back to `createdAt`). **Merge** = the sync merge rules ("newest `updatedAt` wins per row; tombstones honoured; rows only here are kept"); **Replace** = this device becomes the file: file rows are stamped `updatedAt = now`, every local row not in the file is deleted and remembered as a tombstone, non-secret settings are cleared then loaded. One transaction; `RestoreResult` includes `skipped` (unrepairable rows). **`wipeAll`** (Delete all data) = Replace with an empty file.
- **CSV** (`lib/csv.ts`, PapaParse):
  - Subscriptions columns: `name, kind, category, status, cost, tax, cadence, nextChargeDate, autopay, autopayDiscount, trialEndDate, autoConverts, cancelledOn, accessEndDate, accountEmail, platform, cardNetwork, cardLast4, cardExp, manageUrl, lineItems, notes`. `lineItems` is `label:amount|label:amount`. Import re-links/creates accounts (by email) and cards (by network+last4); bad rows are skipped and reported (first 3 errors shown).
  - Transactions columns: `date, type, description, amount, category, recurring, subscription` (sub linked by name).
  - **Formula-injection safe:** text cells starting with `= + - @` are prefixed with `'` on export and unprefixed on import.
  - CSV imports **add** rows (no replace/dedupe).

### 11.1 Cloud sync (optional; `src/sync/`, `worker/`) — dormant until configured

**Architecture.** Two Cloudflare Workers (same shape as the owner's Boundless app): `ledger` serves the static PWA; `ledger-sync` (`https://ledger-sync.<your-account>.workers.dev`) is a tiny API in front of one R2 object (`ledger-data.json` in bucket `ledger-sync`). The browser never holds any Cloudflare/R2 key — only the Worker URL and a shared bearer token. With sync off, **no network request is ever made** (`syncNow` returns `dormant` before touching the network; unit-tested). Setup/runbook: `docs/cloudflare-setup.md`.

**Worker (`worker/sync-worker.js`, `worker/wrangler.toml`).** Bindings/vars: R2 `BUCKET`→`ledger-sync`, secret `SYNC_TOKEN`, `ALLOWED_ORIGIN` (placeholder in tracked `wrangler.toml`; real value from gitignored `worker/allowed-origins.local` via `npm run deploy:sync` → `wrangler deploy --var`), `OBJECT_KEY=ledger-data.json`. Every route except `OPTIONS` requires `Authorization: Bearer <SYNC_TOKEN>`, compared as SHA-256 digests in constant time (401 otherwise; 500 if bucket/secret missing).
- `GET /ping` → `{ok:true, hasData, size}`.
- `GET /sync` → the stored JSON + `ETag` (+ `Cache-Control: no-store`), or `404 {empty:true}`.
- `PUT /sync` → needs `If-Match: <etag>` (replace) or `If-None-Match: *` (first upload), else **428**; `Content-Type` must be JSON (**415**); body ≤ **10 MB** (**413**), non-empty and valid JSON (**400**); R2 `onlyIf` makes the write atomic → **412 `{conflict:true}`** if the object changed since the ETag. Weak-ETag (`W/"…"`) forms are accepted.
- CORS: echoes an allowed origin (else the first), `Allow-Methods GET, PUT, OPTIONS`, `Allow-Headers Authorization, Content-Type, If-Match, If-None-Match`, `Expose-Headers ETag`; errors carry CORS headers too.

**What is synced.** The five tables + tombstones, as a normal Ledger JSON backup (`{app:'ledger', schemaVersion:2, data:{…, tombstones}}`), so the object in R2 is also a restorable backup. **Never synced:** all `settings` rows (notification hour, the BYOK `vision` key, and the sync config with token/passphrase itself). Verified: neither token, passphrase nor vision key appears in the uploaded file.

**Optional end-to-end encryption.** With a passphrase the backup JSON is encrypted on the device (AES-256-GCM, key = PBKDF2-SHA256, 250 000 iterations, random 16-byte salt + 12-byte IV) and stored as `{format:'ledger-sync-encrypted', version:1, kdf:'PBKDF2-SHA256', iterations, salt, iv, ciphertext}` (base64) — same envelope structure as Boundless. Cloud sees only ciphertext. Errors: `needs-passphrase` (cloud copy encrypted, none set here), `wrong-passphrase`. All devices must use the same passphrase; a lost passphrase makes the cloud copy unreadable (local data is unaffected). An unencrypted cloud copy is still readable when a passphrase is set; the next upload encrypts it.

**Merge rules (`sync/merge.ts`, pure & unit-tested).** (1) A row on both sides: the copy with the larger `updatedAt` wins; tie → keep local. (2) Deletions are tombstones keyed `table:rowId` (latest `deletedAt` kept): a row stays deleted if `deletedAt >= updatedAt`; if it was edited **after** the deletion the row survives and the tombstone is dropped. (3) Tombstones are table-scoped. (4) Two different alert rows sharing a `reminderKey` collapse to the newest. Merge is idempotent and order-independent.

**Sync round (`sync/syncEngine.ts`).** pull (`GET /sync`) → decrypt/validate/**sanitize** → merge into the local DB in **one** read-merge-write Dexie transaction (flagged `markSyncTransaction` so incoming `updatedAt`s are kept; rows are deleted before written so the unique `reminderKey` index can't be violated; unchanged rows untouched) → if the merged result differs from the cloud copy, `PUT` with `If-Match` (or `If-None-Match: *` for the first upload) → on **412** repeat from the pull, up to **4** attempts, then a `conflict` error ("Try again in a moment"). A brand-new empty install does not create an empty cloud file. The summary stored in `settings['sync']`: `{pulled, removed, uploaded, total}` + `lastSyncedAt`/`lastError`.

**Concurrency.** `syncNow` joins an in-flight sync (module-level promise) and takes `navigator.locks.request('ledger-sync')` so two tabs never upload together (falls back to no lock where unsupported).

**Triggers (`sync/useAutoSync.ts`, mounted in `App.tsx`).** App launch; return to foreground (≥ **2 min** since the last run); `online` event (≥ 2 min); and **20 s after the last local edit** (≥ 30 s since the last run) via `onLocalChange` — fired by the Dexie hooks, `deleteRecord(s)` and backup restore, never by sync-engine writes. Skipped while the tab is hidden or offline. The service worker does **not** sync (data it changes — e.g. a notification "Mark Paid" — is pushed on the next app open).

**Untrusted-data hardening (`sync/sanitize.ts`).** Cloud data and imported backups are rebuilt field-by-field from a whitelist: unknown fields dropped; `manageUrl` only if `http(s)`; enums clamped (category→`Other`, platform→`Direct merchant`, network→`Other`); money rounded/clamped, dates must be `YYYY-MM-DD`; `last4` must be exactly 4 digits (anything longer drops the card — the "no full PAN" rule); rows missing required fields are dropped and counted; duplicate ids keep the newest; a snapshot with a newer `schemaVersion` is refused.

**Errors shown to the user** (`SyncError` codes): `network` (unreachable / CORS), `auth` (token rejected), `not-found` (wrong address — e.g. the app's own URL answers `/ping` with a page, not Worker JSON), `server`, `too-large`, `bad-remote`, `needs-passphrase`, `wrong-passphrase`, `conflict`.

**Verification status.** ✅ Real-browser end-to-end on the deployed Workers: two separate IndexedDBs (live `workers.dev` origin and `localhost:4173` preview) — wrong token → clear error; Test connection (empty cloud); first sync uploaded 21 items; second device pulled all 21 and uploaded nothing; a UI deletion on device 2 auto-synced after ~20 s as a tombstone, and device 1 removed the row; a "Mark Paid" on device 1 auto-synced and device 2 pulled the new transaction + updated subscription; two-step Forget settings. Test data was then deleted from R2 (bucket verified empty). 🧪 Merge/tombstone rules, concurrency (412 retry), encryption, sanitizer, secrets-not-synced and Worker conflict handling are covered by Vitest. ⚠️ Not verified: sync behavior on iOS/Android installed PWAs, background/visibility triggers on real devices, long offline periods across many devices.

## 12. PWA & offline

- **Manifest** (generated into `manifest.webmanifest`): `id "/"`, `name/short_name "Ledger"`, `start_url "/"`, `scope "/"`, `display standalone`, `orientation portrait-primary`, `theme_color` and `background_color` `#09090b`, categories finance/productivity, icons (any 192/512 rounded; **maskable 192/512** full-bleed with art in the 78% safe zone), 2 shortcuts. `public/` also has `apple-touch-icon.png` (180), `favicon.svg`, `favicon-32x32.png`. `index.html` sets `apple-mobile-web-app-*` meta tags, `viewport-fit=cover`.
- **Service worker** `src/sw.ts` (custom, built with `injectManifest`, `rollupFormat es`, emitted as single self-contained `dist/sw.js`): precache (`**/*.{js,css,html,svg,png,ico,webmanifest,woff2}`, ignoring `ocr/**`; the build log reports "24 entries ≈ 588 KiB" and the live deployment's Cache Storage held 16 distinct app-shell URLs), `cleanupOutdatedCaches`, `NavigationRoute → index.html`, `/ocr/` CacheFirst, `skipWaiting` + `clients.claim` (auto-update), reminder/periodic-sync/notification-action handlers.
- Registration: `registerSW({immediate:true})` in `main.tsx` (classic script). SW disabled in `vite dev` (`devOptions.enabled:false`); test PWA behavior with `npm run build && npm run preview`.
- **Hosting (Cloudflare Workers Static Assets):** root `wrangler.toml` (`name = "ledger"`, `assets = { directory = "./dist", not_found_handling = "single-page-application" }`, `compatibility_date = "2026-12-01"`); deploy = `npm run build` + `npx wrangler deploy` → `https://ledger.<your-account>.workers.dev`. `public/_headers` → `dist/_headers`: `no-cache` on `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest`; `public, max-age=31536000, immutable` on `/assets/*`; `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` on everything. Verified ✅ on the live URL: SW registers/activates/controls, precache populated (16 URLs), `#/trials` and `#/settings` render, `/ocr/*` cached into `ocr-assets-v1`, headers as listed. GitHub auto-deploy (Workers Builds) is **not linked yet** — dashboard-only (no CLI scope); steps in `docs/cloudflare-setup.md` §2.
- Offline: verified ✅ — with the preview server stopped, the app reloads from the SW cache with all data, and OCR still works.
- Install: `beforeinstallprompt` captured at module load (`hooks/usePlatform.ts`), `appinstalled` clears it; iOS detection incl. iPadOS (MacIntel + touch) and Safari-vs-other-browser.
- Storage: `navigator.storage.persist()` requested on load; `estimate()` shown.

---

## 13. Sample data (`src/db/seed.ts`, Settings → Load sample data)

Dates are relative to today so banners/reminders are live. Accounts: `alex@example.com` (Personal), `work@example.com` (Work / dev). Cards: Visa ••••0741 (exp 09 / +2 yrs), Mastercard ••••4508 (expires next month — triggers the "expires within 60 days" badge). Trials: Paramount+ (auto, ends +1 day, $7.99), Notion AI (auto, +6 days, $10 + $0.80 tax), Audible promo (no charge, +12 days). Active: Netflix, Spotify, iCloud+ 2 TB, Google One (annual), Cursor Pro, **Verizon Wireless** (manual, due +1 day, 4 itemized lines, $10/mo AutoPay discount, notes), **Public Storage** (manual, $5 discount), Renters Insurance (annual). Cancelled: Hulu (today, access +30 days), Peacock (past). Ledger: recurring $5,200 paycheck, two expenses. One open decline on the Mastercard linked to its subscriptions.

---

## 14. File map

```
index.html                 vite.config.ts           tsconfig.json         package.json
wrangler.toml              Cloudflare Worker (static assets) config for the app: name "ledger", ./dist
README.md  PROJECT_REFERENCE.md  AGENTS.md  ARCHITECTURE.md  PRD.md
docs/screenshots/          README images
docs/cloudflare-setup.md   hosting + GitHub auto-deploy steps + sync Worker runbook
scripts/generate-icons.mjs   scripts/copy-ocr-assets.mjs   scripts/deploy-sync.mjs
public/                    icons, favicon, _headers (cache rules → dist/_headers) (+ generated, git-ignored ocr/)
worker/    sync-worker.js (the ledger-sync Worker, plain JS) · wrangler.toml · allowed-origins.local.example
           · allowed-origins.local (gitignored CORS allow-list for deploy:sync) · fake-r2.js (test-only in-memory R2)
           · sync-worker.d.ts / fake-r2.d.ts (types so tests can import the JS)
src/
  main.tsx                 SW registration + React root
  App.tsx                  HashRouter, routes, starts reminder scheduler + auto-sync
  sw.ts                    service worker
  index.css                Tailwind import, theme font vars, safe-area helpers
  db/       types.ts · db.ts (schema v1+v2, updatedAt hooks, markSyncTransaction, onLocalChange, deleteRecord(s)) · seed.ts
  lib/      actions · backup · csv · dates · finance · money · notify · ocr · parser ·
            reminderRunner · reminders · vision   (+ parser.test.ts, logic.test.ts)
  sync/     config · configStore · errors · envelope · httpTransport · merge · sanitize · snapshot ·
            syncEngine · syncService · useAutoSync   (+ merge.test.ts, sync.test.ts, worker.test.ts)
  test/     syncHarness.ts (real Worker in-process on a fake R2 bucket + per-device fake databases)
  hooks/    useData.ts (live queries, useLookups, useSetting) · usePlatform.ts (install/online/storage)
  components/ Layout · StatusBits · TodayBanner · CancelDialog · SubscriptionForm ·
              SubscriptionCard · TransactionForm · DeclineForm · CloudSync · ui · icons
  pages/    Dashboard · Trials · Active · Cancelled · Payments · Ledger · Alerts · Import · Settings · More
```
Rule of thumb: `db/`, and `lib/{actions,dates,finance,money,reminders,reminderRunner}` are UI/DOM-free because the service worker imports them. `src/sync/` and `lib/backup.ts` are page-only (the service worker never syncs or restores).

---

## 15. Testing & verification

- `npm test` → **60 Vitest tests** in 5 files. The original 22 (`parser.test.ts` + `logic.test.ts`): parser (7: standard receipt, total−tax, auto-converting trial, no-payment promo, annual + year rollover, carrier category, junk input), date cadence math, burn/trial/what-if/cashflow math, **strict reminder semantics** (yesterday/today/tomorrow/+2, kinds, actions, banner), reminder runner (permission, notify hour, de-dup, no late fire), `markPaid`/`markCancelled`/trial conversion, JSON backup round-trip + merge idempotency + foreign-file rejection, CSV subscription/transaction round-trip with relinking, CSV formula-injection round-trip. New for hosting/sync (38): `worker.test.ts` (14 — the real Worker script: 401 variants, 500 when unconfigured, preflight without token, `/ping`, `GET` empty/404 vs stored+ETag, trailing slash + `OBJECT_KEY`, 404s, first-upload/412 conflict, `If-Match` stale vs current + weak ETag, 428, 415/400/413, CORS echo/fallback/error headers); `merge.test.ts` (9 — newest-wins/tie, idempotent + order-independent, tombstone vs older/equal/newer edits both directions, table-scoped tombstones, reminder-key de-dupe, Replace semantics, diff counts); `sync.test.ts` (15 — v1→v2 upgrade backfill, `updatedAt` hooks + sync-write flag, `deleteRecord` tombstones, two-device first sync/no empty upload/no-op repeat, deletion never resurrected, offline edits on both devices, **412 retry**, conflict give-up, encryption round-trip + needs/wrong passphrase, secrets never uploaded, backup/restore ignores `sync` settings, envelope/foreign/newer file rejection, sanitizer, dormant `syncNow`, error recording).
- `npm run build` must pass typecheck, emit `dist/sw.js` with an injected precache manifest (log: 24 entries), and `dist/manifest.webmanifest`.
- Browser-verified on the production build (✅): dashboard numbers, banner, what-if, trials ordering/badges, cancel flow + live updates, cancelled view, card filtering and exposure math, OCR (dark and light screenshots, online and offline), SW precache + OCR runtime cache, offline reload with the server down, mobile layout, all 10 routes render without errors.

---

## 16. Security & privacy notes
No Ledger-run server; no analytics. By default nothing leaves the device; the only optional outbound calls are (a) the user-configured BYOK vision API and (b) cloud sync to the owner's *own* `ledger-sync` Worker (HTTPS only; the sole exception is `http://localhost` for dev). Card data limited to last 4 + expiry (also enforced on imported/cloud data: `last4` must be exactly 4 digits). External links open with `noopener noreferrer`. CSV export neutralizes formula injection. Vision output is validated before use. URLs from the form must be http(s), and `manageUrl` from cloud/backup data is re-validated (a `javascript:` URL is dropped). Notification text is built from local data only.
- **Sync secrets:** the Worker address, token and optional passphrase live only in `settings['sync']` on each device. They are excluded from JSON backups, ignored when restoring a file, never uploaded, and cleared by "Forget settings". The Worker's `SYNC_TOKEN` is a Wrangler secret (never in the repo); rotate it with `npx wrangler secret put SYNC_TOKEN -c worker/wrangler.toml` and re-enter it on each device. Anyone holding the token can read/overwrite the cloud copy (use the encryption passphrase if the cloud copy should be unreadable to token holders/Cloudflare).
- **Cloud data is untrusted** on the way in (`sanitizeSnapshot`) and conflicts are resolved by ETag preconditions enforced by R2, not by the client.

---

## 17. Known limitations & design decisions
- Reminders can't fire at an exact time without a server (see §9); missed days are not back-filled by design.
- Month-end drift when advancing monthly dates (31st → 28th).
- Single currency (USD), single user. Sync is optional, whole-snapshot (one JSON object, ≤ 10 MB at the Worker), last-writer-wins **per row** — two devices editing the *same* row offline: the later edit replaces the whole row (no field-level merge). Tombstones are never pruned. Clock skew between devices can make an older edit win (timestamps are device clocks).
- Reminder notifications are still per-device; synced reminder rows only stop a second device from re-notifying *after* it has synced.
- `Trial` price fields mean "after trial"; promos still store a regular price for reference.
- CSV imports append (don't dedupe). Delete is permanent (Cancel preserves history).
- OCR is English only; heuristics can miss unusual layouts — the confirmation form is the safety net.
- Charge amounts for annual/quarterly items are shown per cycle, with monthly equivalents in totals.

## 18. Roadmap ideas
Field-level sync merge, tombstone pruning, a service-worker background sync, per-category budgets, multi-currency, reminder lead-time options (currently fixed by requirement), email-forward ingestion (needs a server), reactivate-with-date dialog.

## 19. Glossary
**Burn rate** monthly recurring spend · **Billed** active paid items · **Trial conversion** an auto-converting trial turning into a paid charge · **Promo** trial that ends without billing · **Blast radius** items affected if a card fails · **Access end date** last day of paid access after cancelling.

## 20. Not verified in the dev environment (needs real device/permission)
Notification delivery, notification action buttons, periodic background sync, the native `beforeinstallprompt` install flow, iOS Safari behavior, the BYOK vision API against a live provider, and the file-picker UI for JSON/CSV import (the underlying logic is unit-tested). Also not verified: the install prompt and offline reload on the live `workers.dev` origin (offline was proven on `npm run preview`; the same service worker is deployed), iOS/Android behavior of cloud sync, GitHub auto-deploy (not linked yet — dashboard step in `docs/cloudflare-setup.md` §2). Treat these as "implemented, awaiting on-device confirmation".
