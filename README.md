# Ledger

**A local-first, installable PWA for personal finance, recurring bills and subscriptions.**
Know what you really pay each month, never get surprised by a trial that converts, and see exactly what breaks when a card declines — with all data stored privately on your device. No account, no telemetry, no server run by anyone but you (optional cloud sync uses *your own* Cloudflare Worker).

![Ledger dashboard](docs/screenshots/dashboard.png)

## Highlights

- **Burn-rate dashboard** — "Currently billed" costs by category (Digital Subscriptions, Housing / Storage, Mobile / Utilities, Insurance, Other), separate from **Upcoming Trial Conversions** (the extra monthly cost if you cancel nothing).
- **Cashflow in one ledger** — income, one-off expenses and recurring bills → net cashflow and the discretionary budget left after fixed commitments.
- **What-If simulator** — flip any subscription or trial off to instantly see monthly and annual savings (nothing is saved).
- **Four lifecycle views** — Active Trials (`Cancel Before <date>` + one-click cancel link), Active Paid & Bills (AutoPay vs Manual badges, AutoPay-discount flags, itemized lines), Cancelled (access-end dates preserved, savings tracked), and a Payment Methods / Accounts / Platforms matrix.
- **Card blast radius** — tap `Visa ••••0741` to filter everything on that card and see the monthly exposure if it declines, expires or is replaced. Log decline alerts against a card and its affected subscriptions.
- **Smart intake** — drop a billing screenshot (on-device OCR via `tesseract.js`, works offline) or paste a receipt email; Ledger pre-fills a confirmation form. Optional bring-your-own-key vision API.
- **Strict 1-day-before reminders** — web notifications fire exactly one day before a trial end, renewal or manual-bill due date (never earlier, never after) with **Mark Paid / Mark Cancelled** actions, plus an in-app Today/Tomorrow banner.
- **Truly installable & offline** — Workbox service worker, standalone manifest with maskable icons, Install button (Chromium/Android) and an iOS "Add to Home Screen" guide, plus online/offline and storage indicators.
- **Your data, portable** — JSON backup/restore (replace or merge) and CSV export/import.
- **Optional cross-device sync** — off by default. Point Ledger at your own `ledger-sync` Cloudflare Worker (R2-backed, bearer-token protected) and your devices stay in step: per-item newest-edit-wins, deletions propagate, optional end-to-end encryption with a passphrase. See [docs/cloudflare-setup.md](docs/cloudflare-setup.md).

![Cards & accounts matrix](docs/screenshots/cards-matrix.png)

## Tech stack

React 19 · TypeScript · Vite · Tailwind CSS v4 · Dexie (IndexedDB) · vite-plugin-pwa (Workbox `injectManifest`) · tesseract.js · date-fns · PapaParse · Vitest · Cloudflare Workers + R2 (hosting and optional sync)

## Getting started

Requires Node.js 20.19+ (developed on Node 26).

```bash
npm install
npm run dev          # dev server (SW disabled in dev)
npm run build        # typecheck + production build + service worker
npm run preview      # serve the production build — use this to test PWA / offline / install
npm test             # unit tests (Vitest)
npm run icons        # regenerate PWA icons into /public
npm run deploy:sync  # publish ledger-sync (reads gitignored worker/allowed-origins.local)
```

`npm run dev` and `npm run build` first copy the OCR engine assets from `node_modules` into `public/ocr` (git-ignored).

To try the app with data, open **Settings → Load sample data**.

### Deploying

`dist/` is a static site. The reference deployment is a **Cloudflare Worker with Static Assets** (`wrangler.toml`): `npm run build` then `npx wrangler deploy` publishes it at `https://ledger.<your-account>.workers.dev`. Cache rules live in `public/_headers`. Any other HTTPS static host works too — routing uses the URL hash, so no rewrite rules are needed. Installability, service workers and notifications require HTTPS (or `localhost`). For optional cloud sync, copy `worker/allowed-origins.local.example` → `worker/allowed-origins.local`, put your real app origin there, then `npm run deploy:sync`. Step-by-step (including GitHub auto-deploy and cloud sync) is in [docs/cloudflare-setup.md](docs/cloudflare-setup.md).

## Privacy

All data lives in your browser's IndexedDB. Only the **last 4 digits** and expiry of a card are ever stored. On-device OCR never uploads your screenshots. The optional vision API (off by default) sends the image you choose to the provider you configure; its key is stored locally and excluded from backups. Optional cloud sync (off by default) sends your data only to the Worker address you enter — never to anyone else — and the token, passphrase and vision key are never synced or backed up; set a passphrase to make the cloud copy unreadable to everyone else. Even with sync, **export a backup occasionally** — clearing site data erases the local copy.

## Reminders: how they actually work

Browsers can't wake a web app at an exact time without a server. Ledger checks for due reminders on launch, when the app returns to the foreground, hourly while open, and (installed Chromium PWAs) via Periodic Background Sync. A reminder only fires on the day before the due date, so a day with no check is skipped rather than delivered late. The Today/Tomorrow banner is the reliable fallback. iOS supports notifications only for Home-Screen-installed apps and doesn't render action buttons.

## Documentation

| Doc | What it's for |
|---|---|
| [PROJECT_REFERENCE.md](PROJECT_REFERENCE.md) | Exhaustive reference: every screen, flow, rule, formula, file and behavior. Feed this to an AI to give it full context. |
| [AGENTS.md](AGENTS.md) | Instructions for AI coding agents working in this repo (commands, conventions, gotchas, doc-maintenance rule). |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Stack, data schema, PWA/SW design, money model, reminder engine. |
| [PRD.md](PRD.md) | Product requirements and status. |

## License

Private project — all rights reserved.
