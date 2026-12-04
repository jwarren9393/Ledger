# Cloudflare setup: hosting, GitHub auto-deploy, cloud sync

Ledger uses **two** Cloudflare Workers, the same shape as the Boundless app:

| Worker | Config | What it is | URL |
|---|---|---|---|
| `ledger` | `wrangler.toml` (repo root) | Serves the built PWA (`dist/`) with Workers Static Assets | `https://ledger.jakwanwwarren.workers.dev` |
| `ledger-sync` | `worker/wrangler.toml` | Tiny token-protected API that stores one JSON snapshot in an R2 bucket (`ledger-sync`) | `https://ledger-sync.jakwanwwarren.workers.dev` |

## 1. Hosting the PWA (`ledger` Worker)

- `wrangler.toml` → `name = "ledger"`, `assets = { directory = "./dist", not_found_handling = "single-page-application" }`, `compatibility_date = "2026-12-01"`. There is no Worker script; Cloudflare serves the files directly.
- `public/_headers` (copied to `dist/_headers` by Vite) sets: `no-cache` on `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest`; `public, max-age=31536000, immutable` on `/assets/*`; `nosniff` + `Referrer-Policy: no-referrer` everywhere.
- Manual deploy (also what the Cloudflare build runs):
  ```powershell
  npm run build
  npx wrangler deploy
  ```
- **Verified on the live `*.workers.dev` URL:** the service worker registers, activates and controls the page; 16 app-shell files are precached; `#/…` routes render; `/ocr/*` files are fetched with correct MIME types and land in the `ocr-assets-v1` runtime cache; the cache headers above are served.
- **Not verified here:** the browser's install prompt and offline reload on the workers.dev origin (the same service-worker code was proven offline on the production build via `npm run preview` with the server stopped).

## 2. GitHub auto-deploy (Workers Builds) — dashboard steps

**Status:** the `ledger` Worker is deployed and can be redeployed any time with `npx wrangler deploy`, but it is **not yet linked to GitHub**. Linking requires authorising the Cloudflare GitHub App against `jwarren9393/Ledger`, and neither the Wrangler OAuth token nor the Cloudflare MCP connection used here has the *Workers CI* permission, so it cannot be done from the CLI. One-time steps in the dashboard (about two minutes):

1. Cloudflare dashboard → **Workers & Pages** → **ledger** → **Settings** → **Builds** → **Connect** (Git repository).
2. Choose **GitHub**, authorise/install the Cloudflare GitHub App if asked (grant access to `jwarren9393/Ledger`), and pick the repo `jwarren9393/Ledger`.
3. Set: **Production branch** `main` · **Build command** `npm run build` · **Deploy command** `npx wrangler deploy` · **Root directory** `/` (leave default).
4. Add a build **variable** `NODE_VERSION` = `22` (Vite 8 needs a modern Node).
5. Save, then push to `main` (or press **Retry build**). Check **Deployments** (or `npx wrangler deployments list --name ledger`) to confirm.

The Worker name in the dashboard must stay `ledger` (it must match `name` in `wrangler.toml`). Do **not** connect the sync worker (`ledger-sync`) to GitHub unless you also add a build config for it — it is deployed by hand with `npx wrangler deploy -c worker/wrangler.toml` and rarely changes.

## 3. Cloud sync (`ledger-sync` Worker + R2)

See the "Cloud sync" section appended below.
