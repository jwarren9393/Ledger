# AGENTS.md — instructions for AI coding agents working on Ledger

Ledger is a **local-first, installable PWA** (React + TypeScript + Vite + Tailwind v4 + Dexie/IndexedDB + `vite-plugin-pwa`) for personal finance, recurring bills and subscriptions. **No Ledger-run backend, ever** — all data stays in the browser unless the owner opts into syncing through their *own* Cloudflare Worker + R2 bucket (`worker/`, `src/sync/`). For the complete picture read [PROJECT_REFERENCE.md](PROJECT_REFERENCE.md); for design rationale read [ARCHITECTURE.md](ARCHITECTURE.md); product intent is in [PRD.md](PRD.md).

The owner prefers working directly in code (create, debug, iterate) with concise, honest status reports.

---

## ⚠️ RULE #1 — Keep the living docs updated (mandatory)

These five files are **living docs**. Any change that affects behavior, UI, data model, configuration, dependencies, scripts, file structure, or known limitations **must update the relevant docs in the same change/commit**:

| Doc | Update when… |
|---|---|
| **README.md** | Features, setup/scripts, deployment, privacy, tech stack, or public-facing claims change. Keep it concise and public-friendly. |
| **PROJECT_REFERENCE.md** | **Anything** changes: screens, labels, flows, rules/formulas, schema, parsing heuristics, PWA/SW behavior, file map, test counts, verification status. It must stay exhaustive and accurate — it is the document the owner gives to other AIs to explain the whole app. |
| **AGENTS.md** | Commands, conventions, gotchas, or workflow rules change (including this rule). |
| **ARCHITECTURE.md** | Stack, schema, module boundaries, PWA/reminder/intake/backup design change. |
| **PRD.md** | Requirements or their status (✅/🟡/⬜) change; new scope or backlog items. |

Checklist before finishing any task:
1. Did code behavior/UI/config change? → update PROJECT_REFERENCE.md (and ARCHITECTURE/PRD if design/requirements moved).
2. Did setup, scripts, features or privacy claims change? → update README.md.
3. Did a command, convention or gotcha change? → update AGENTS.md.
4. Are the docs still *true*? Remove or correct stale statements — never leave aspirational text that the code doesn't do. Mark unverified behavior explicitly (see PROJECT_REFERENCE §20).
5. Mention doc updates in the commit message.

Never claim something works unless it was run. Report what was verified vs. not.

---

## Commands

```bash
npm install
npm run dev          # Vite dev server (service worker disabled in dev)
npm run build        # tsc --noEmit && vite build  (must emit dist/sw.js + dist/manifest.webmanifest)
npm run preview      # serve dist/ — the ONLY correct way to test PWA/offline/install/SW (default http://localhost:4173)
npm test             # Vitest (60 tests; fake-indexeddb; the sync Worker runs in-process on a fake R2)
npm run typecheck    # tsc --noEmit
npm run icons        # regenerate public/ icons from scripts/generate-icons.mjs
npx wrangler deploy  # publish dist/ to the `ledger` Cloudflare Worker (run `npm run build` first); config: ./wrangler.toml
npm run deploy:sync  # publish `ledger-sync` using gitignored worker/allowed-origins.local for ALLOWED_ORIGIN
npx wrangler secret put SYNC_TOKEN -c worker/wrangler.toml   # set/rotate the sync token (NEVER commit it)
npm run ocr-assets   # copy Tesseract worker/core/lang from node_modules → public/ocr (auto-run by dev/build)
```

Definition of done for code changes: `npm run build` passes (includes typecheck), `npm test` passes, and — for UI/PWA changes — the production build was exercised in a browser via `npm run preview`.

## Environment gotchas (Windows)
- Shell is **PowerShell**; the repo path may contain **spaces** — always quote paths. Don't chain with `&&` in older PowerShell; use `;`.
- `npm` writes warnings to stderr, which PowerShell reports as `NativeCommandError` even on success — judge by exit code/output, not that banner.
- Installing scoped packages in PowerShell: quote them (`npm i -D '@scope/pkg'`) because `@` is the splat operator.
- Don't use blind regex rewrites on source files via PowerShell (`-replace` + `Set-Content` corrupted `src/sw.ts` once). Use editor tools.
- Git: branch `main`, remote `origin` → public GitHub repo `jwarren9393/Ledger`; use `gh` (already authenticated). CRLF warnings on commit are harmless.
- Sync Worker CORS: keep your real app origin in gitignored `worker/allowed-origins.local` (see `worker/allowed-origins.local.example`) and deploy with `npm run deploy:sync` — never commit a personal `*.workers.dev` subdomain.
- To stop the preview server: find the PID listening on 4173 (`Get-NetTCPConnection -LocalPort 4173`) and `Stop-Process`.

## Architecture rules (do not break)
1. **No Ledger-run backend / no external requests** for app function. OCR assets are self-hosted under `/ocr`. The only optional outbound calls are the user-configured BYOK vision API and cloud sync to the user's own sync Worker. With sync off, `syncNow` must stay a no-network no-op. The browser must never hold R2/Cloudflare credentials — only the Worker URL + bearer token.
2. **Money = integer cents. Dates = local `YYYY-MM-DD` strings. IDs = UUID strings.** Never store floats for money or `Date` objects for calendar dates. Use `lib/dates.ts` / `lib/money.ts` helpers.
3. **UI-free shared modules:** `src/db/*` and `src/lib/{actions,dates,finance,money,reminders,reminderRunner}.ts` are imported by the **service worker** — no React, no `document`/`window`, no `localStorage` in them.
4. **Dexie schema:** never edit `version(1)` or `version(2)`; add `version(n+1)` with an `upgrade`, bump `SCHEMA_VERSION`, and keep backup import compatible (v1 files must still import). `alerts.reminderKey` is a **unique** index and doubles as the reminder de-dup record; reminder alert ids are `reminder:<reminderKey>` so devices converge. Any upgrade that writes rows must call `markSyncTransaction(tx)` first.
4a. **Sync invariants:** every synced row (accounts, payment_methods, subscriptions, transactions, alerts) has `updatedAt` — set it at creation sites (hooks refresh it on update). **Delete synced rows only via `deleteRecord`/`deleteRecords` (`db/db.ts`)** so a tombstone is written; a raw `table.delete` will let the row come back from the cloud. Writes that must keep their own timestamps (sync, restore, upgrades) run inside a transaction flagged with `markSyncTransaction`. `settings` are never synced; secret settings (`vision`, `sync`) are excluded from backups/restore (`SECRET_SETTINGS` in `lib/backup.ts`). Anything coming from the cloud or a backup file goes through `sanitizeSnapshot` first. Changing the merge rules requires updating `merge.test.ts`/`sync.test.ts`. **The sync token is a Wrangler secret — never commit it** (not in `wrangler.toml`, docs, or tests).
5. **Reminders are STRICTLY 1 day before** the due date: `collectDue` matches only `dueDate === tomorrow`. Don't add earlier/later windows. Changing this requires a requirements change in PRD.md plus updated tests.
6. **`self.__WB_MANIFEST` must remain a literal** in `src/sw.ts` (use `declare const self: SWScope`, never alias `self`) or the build fails. Keep `src/sw.ts` free of DOM-only APIs; SW output must stay a single self-contained script (it's registered as a classic worker).
7. **HashRouter** stays (no server rewrites, notification deep-links rely on `/#/…`).
8. Trial rows store the **post-trial** price in `costCents/taxCents/cadence`; `autoConverts=false` promos must contribute **0** to burn and What-If.
9. `bill_payment` transactions are history only — never count them in monthly expenses (double counting with fixed costs).
10. Only **last 4 digits + expiry** of cards may be stored. Never add fields for full PAN/CVV.
11. Mark Cancelled **preserves** access-end date, cancel date and former cost; deleting is separate and permanent.
12. When adding user-facing external links use `target="_blank" rel="noopener noreferrer"`; validate user URLs as http(s).
13. Dark-mode-first palette (`zinc-950` surfaces, emerald accent). Reuse `components/ui.tsx` primitives; keep mobile-first (bottom tabs) and desktop (sidebar) layouts working.

## Code conventions
- TypeScript strict; no unused locals/params; function components + hooks; named helpers over inline logic. Keep pure logic in `src/lib` with unit tests; keep React hooks above any early `return`.
- Data in components comes from live queries in `hooks/useData.ts` (`useSubs`, `useCards`, `useLookups`, …) so UI updates automatically when the SW or another tab changes IndexedDB.
- Writes that touch several tables go in a `db.transaction`. Account/card creation from forms must **re-use** existing records (match lowercased email; last4+network) to avoid duplicates.
- Forms: validate, show an inline `role="alert"` message, no silent failures. Destructive actions use `confirm()`.
- Tailwind v4: theme/config lives in `src/index.css` (`@theme`), not a JS config.
- Comments explain *why*, not what.

## Where things live
See the file map in [PROJECT_REFERENCE.md §14](PROJECT_REFERENCE.md). Quick pointers:
- Schema/types: `src/db/types.ts`, stores: `src/db/db.ts`, demo data: `src/db/seed.ts`
- Burn/cashflow/what-if math: `src/lib/finance.ts`
- Mark Paid / Mark Cancelled: `src/lib/actions.ts`
- Reminders: `src/lib/reminders.ts` (pure), `reminderRunner.ts` (DB), `notify.ts` (page), `src/sw.ts` (worker)
- Receipt parsing: `src/lib/parser.ts`; OCR: `src/lib/ocr.ts`; BYOK vision: `src/lib/vision.ts`
- Backup/CSV: `src/lib/backup.ts`, `src/lib/csv.ts`
- PWA config: `vite.config.ts` (manifest, injectManifest globs), icons: `scripts/generate-icons.mjs`

## Testing guidance
- Add/adjust Vitest tests with any logic change (`src/lib/*.test.ts`); DB-backed tests use `fake-indexeddb/auto`.
- For PWA/UI work: `npm run build && npm run preview`, then test in a browser. To prove offline behavior, **stop the preview server** and reload (network-emulation toggles don't affect the service worker's own fetches).
- Notification delivery/actions, periodic sync, install prompts, and iOS can't be fully verified in the dev environment — say so explicitly rather than claiming they work.

## Git workflow
Small, descriptive commits (conventional style, e.g. `feat:`, `fix:`, `docs:`, `chore:`). Include doc updates in the same commit as the change. Push to `origin main` when asked (or when finishing a requested deliverable).
