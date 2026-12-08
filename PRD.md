# Ledger — Product Requirements (living doc)

> Part of the living-docs set: [README](README.md) · [PROJECT_REFERENCE](PROJECT_REFERENCE.md) · [AGENTS](AGENTS.md) · [ARCHITECTURE](ARCHITECTURE.md) · this file. Update them together (rule in AGENTS.md).

> Status legend: ✅ shipped · 🟡 partial / known limitation · ⬜ planned

## 1. Vision

Ledger is a **local-first, installable PWA** that answers three questions at a glance:

1. *What am I really paying every month — and what will I be paying if I forget to cancel a trial?*
2. *What is due or renewing tomorrow, and which card will pay for it?*
3. *If a card declines, expires or is replaced, what breaks?*

All data lives in IndexedDB on the user's device. There is **no Ledger-run backend, no account, no telemetry**. Backups are user-controlled JSON/CSV files. Optionally the user can sync devices through their *own* Cloudflare Worker + R2 bucket (§3.5).

## 2. Users & platforms

Single-user personal finance app: several cards and several account emails. Primary device is a phone (mobile-first, bottom tabs); desktop is a first-class secondary (sidebar). Installable on Android/desktop Chromium (`beforeinstallprompt`) and iOS Safari (Add to Home Screen).

## 3. Functional requirements

### 3.1 PWA & platform
| # | Requirement | Status |
|---|---|---|
| P1 | Web manifest: name/short_name `Ledger`, `display: standalone`, theme/background `#09090b`, 192/512 maskable icons | ✅ |
| P2 | Workbox service worker: offline precache of the app shell + runtime caching (OCR assets) — app fully usable offline | ✅ |
| P3 | In-app Install button + iOS "Add to Home Screen" banner | ✅ |
| P4 | Online/offline indicator + storage status (usage, persistent-storage grant) | ✅ |
| P5 | JSON backup/restore (replace or merge) and CSV export/import (subscriptions, transactions) | ✅ |

### 3.2 Dashboard
| # | Requirement | Status |
|---|---|---|
| D1 | **Currently billed** monthly burn, split by category (Digital Subscriptions, Housing / Storage, Mobile / Utilities, Insurance, Other) | ✅ |
| D2 | **Upcoming trial conversions**: extra monthly cost *if* active auto-converting trials are not cancelled. No-auto-charge promos excluded | ✅ |
| D3 | Income, one-off expenses, recurring bills in one ledger → net cashflow + remaining discretionary budget after fixed commitments | ✅ |
| D4 | **What-If simulator**: toggle any active subscription/trial off → live monthly + annual savings (session-only, nothing persisted) | ✅ |
| D5 | Today/Tomorrow banner on launch with quick actions | ✅ |

### 3.3 Subscription & bill lifecycle (4 views)
| # | View | Status |
|---|---|---|
| L1 | **Active Trials** — chronological by end date; auto-converting (post-trial price + card on file) vs no-auto-charge promo; `Cancel Before <date>` badge; one-click cancellation URL | ✅ |
| L2 | **Active Paid** — name, base + tax, cadence, next charge, status, **AutoPay vs Manual** badge (+ AutoPay discount opportunity), itemized lines/notes | ✅ |
| L3 | **Cancelled / Past** — preserved access-end date ("Cancelled Dec 3 — access until Jan 2, no further charges"), former cost, saved per month | ✅ |
| L4 | **Payment Methods & Platforms matrix** — email × platform × card; click a card to filter every subscription on it (blast radius if it fails) | ✅ |

### 3.4 Smart intake & reminders
| # | Requirement | Status |
|---|---|---|
| S1 | Import from screenshot (client-side OCR, `tesseract.js`, self-hosted) or pasted receipt text → pre-filled confirmation form (service, cost, cadence, next date/trial end, card last 4, email, manage URL) | ✅ |
| S2 | Optional BYOK vision API (OpenAI-compatible) as an alternative extractor; key stays on device | ✅ |
| S3 | Reminders **strictly 1 day before** the trial-end / renewal / manual-due date (never earlier, never after), once per item+date | ✅ |
| S4 | Notification actions: **Mark Paid** / **Mark Cancelled** (trials: Mark Cancelled / Open cancel page) | 🟡 Actions render on Chromium/Android/desktop; iOS and Firefox don't support notification action buttons — use in-app banner |
| S5 | Decline / billing alert log linked to a card and the affected subscriptions | ✅ |

### 3.5 Hosting & optional cloud sync
| # | Requirement | Status |
|---|---|---|
| H1 | Hosted as a static PWA on Cloudflare Workers (Static Assets), installable over HTTPS | ✅ deployed at `https://ledger.<your-account>.workers.dev` |
| H2 | Auto-deploy from GitHub `main` | 🟡 documented dashboard steps (`docs/cloudflare-setup.md` §2); not linked yet — manual `npx wrangler deploy` works |
| Y1 | Sync is **opt-in and dormant**: with it off, no network request is made | ✅ |
| Y2 | Cross-device sync via the owner's own `ledger-sync` Worker + R2; browser holds only Worker URL + bearer token (never R2 credentials) | ✅ |
| Y3 | Per-item newest-edit-wins merge; deletions propagate (tombstones); an edit after a delete revives the item | ✅ |
| Y4 | Safe concurrent writes (ETag preconditions, retry on conflict); two tabs never upload together | ✅ (live two-device test passed; cross-tab lock unit-level only) |
| Y5 | Optional end-to-end encryption (passphrase → AES-256-GCM) | ✅ unit-tested; not exercised in a live browser |
| Y6 | Secrets (sync token/passphrase, BYOK key) never synced or exported; cloud/backup data sanitized before use | ✅ |
| Y7 | Auto-sync on launch, foreground, reconnect and shortly after edits; manual "Sync now" | ✅ (OS-level background sync not provided) |
| Y8 | Field-level merge; tombstone pruning | ⬜ |

## 4. Reminder semantics (precise)

- Reminder *trigger date* = `dueDate − 1 calendar day` in the device's local timezone.
- Due date is: `trialEndDate` for trials; `nextChargeDate` for active items (`renewal` if AutoPay, `manual-due` if not).
- A reminder fires only when **today == trigger date**. If the app/SW never runs that day, it is **not** delivered late (by design — "not after").
- Each `(subscription, dueDate, kind)` fires at most once (unique `reminderKey` in `alerts`).
- Rescheduling: Mark Paid advances `nextChargeDate`, which yields a fresh key for the next cycle.

### Known platform limit (honest)
Browsers have **no reliable "wake at a precise time" API without a server** (the Notification Triggers API was withdrawn). Ledger therefore checks on: app launch, tab/app foreground, an hourly in-page timer, and — where supported (installed Chromium PWAs) — Periodic Background Sync from the service worker. If you never open the app and your OS doesn't grant periodic sync, a reminder can be missed. The Today/Tomorrow banner is the guaranteed fallback.

## 5. Non-goals (v1)
Bank sync / Plaid, multi-user, multi-currency, receipts storage, push from a server.

## 6. Open questions / backlog
- ✅ (done, §3.5) End-to-end encrypted optional cloud sync on user-supplied storage.
- ⬜ Per-item reminder lead-time overrides (currently fixed at exactly 1 day by requirement).
- ⬜ Email-forward ingestion (needs a server; conflicts with zero-backend goal).
- ⬜ Budget envelopes by category.
