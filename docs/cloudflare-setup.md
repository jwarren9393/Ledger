# Cloudflare setup: hosting, GitHub auto-deploy, cloud sync

Ledger uses **two** Cloudflare Workers, the same shape as the Boundless app:

| Worker | Config | What it is | URL |
|---|---|---|---|
| `ledger` | `wrangler.toml` (repo root) | Serves the built PWA (`dist/`) with Workers Static Assets | `https://ledger.<your-account>.workers.dev` |
| `ledger-sync` | `worker/wrangler.toml` | Tiny token-protected API that stores one JSON snapshot in an R2 bucket (`ledger-sync`) | `https://ledger-sync.<your-account>.workers.dev` |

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

The Worker name in the dashboard must stay `ledger` (it must match `name` in `wrangler.toml`). Do **not** connect the sync worker (`ledger-sync`) to GitHub unless you also add a build config for it — it is deployed by hand with `npm run deploy:sync` and rarely changes.

## 3. Cloud sync (`ledger-sync` Worker + R2)

Optional. Ledger works fully without it; sync only does anything once a device is configured in **Settings → Cloud sync**.

### 3.1 One-time provisioning
```powershell
npx wrangler r2 bucket create ledger-sync                    # private bucket (never public)
# Copy the example allow-list and put your real app origin (never commit the .local file):
Copy-Item worker/allowed-origins.local.example worker/allowed-origins.local
# Edit worker/allowed-origins.local → replace <your-account> with your Cloudflare workers.dev subdomain
npm run deploy:sync                                          # publishes https://ledger-sync.<your-account>.workers.dev
npx wrangler secret put SYNC_TOKEN -c worker/wrangler.toml   # paste a long random token (e.g. 32 random bytes, base64url)
```
`worker/wrangler.toml` holds only non-secret config: the R2 binding, `OBJECT_KEY`, and a **placeholder** `ALLOWED_ORIGIN`. Your real CORS allow-list (deployed app origin + `http://localhost:5173` / `4173`) lives in gitignored `worker/allowed-origins.local`; `npm run deploy:sync` (`scripts/deploy-sync.mjs`) reads that file and passes it via `wrangler deploy --var ALLOWED_ORIGIN:…` so a personal `*.workers.dev` subdomain is never committed. Add extra origins there if you host the app elsewhere, then redeploy. The sync token itself exists only as a Wrangler secret and in each device's Settings.

Quick check without the app (replace values):
```powershell
curl.exe -H "Authorization: Bearer <token>" https://ledger-sync.<your-account>.workers.dev/ping   # → {"ok":true,"hasData":false,"size":0}
curl.exe https://ledger-sync.<your-account>.workers.dev/ping                                     # → 401
```

### 3.2 Adding a device
Open the app on the device → **Settings → Cloud sync** → paste the **Sync Worker URL** and **Sync token** (and the passphrase if you use one) → **Test connection** → switch **Sync this device with the cloud** on. The first device uploads its data; later devices pull it and merge with anything they already have (nothing is lost — newest edit per item wins, deletions propagate).

### 3.3 Token rotation / revoking a device
Run `npx wrangler secret put SYNC_TOKEN -c worker/wrangler.toml` with a new value; every device then shows "token was rejected" until the new one is pasted. There is no per-device revocation (single shared token).

### 3.4 Encryption passphrase
Optional; enter the **same** passphrase on every device. The data in R2 is then ciphertext only. Changing it: set the new one on one device and Sync now — that device re-encrypts the cloud copy; other devices will report "wrong passphrase" until updated. **A forgotten passphrase cannot be recovered** — the cloud copy becomes unreadable (local data and JSON backups are unaffected; you could clear the R2 object and re-upload from a device).

### 3.5 Limits & behavior worth knowing
- The whole dataset is one R2 object; the Worker rejects uploads over 10 MB.
- Two devices editing the *same item* offline: the later edit (by device clock) wins the whole item.
- Deleted items are remembered as tombstones indefinitely (tiny).
- Sync runs on app launch, return to foreground, reconnect and ~20 s after edits. It does not run in the background while the app is closed.
- To wipe the cloud copy: `npx wrangler r2 object delete ledger-sync/ledger-data.json --remote`.

### 3.6 Verification status
Verified against the live Worker on 2026-12-04: auth failures, empty bucket ping, first upload, second-device pull, deletion propagation, post-edit auto-sync, Forget settings (see PROJECT_REFERENCE §11.1). Not verified: iOS/Android installed PWAs, encrypted sync in a live browser (unit-tested only).
