#!/usr/bin/env node
/**
 * Deploy ledger-sync with a gitignored CORS allow-list.
 *
 * Reads the first non-empty, non-comment line from worker/allowed-origins.local
 * and passes it as ALLOWED_ORIGIN via `wrangler deploy --var` so the personal
 * workers.dev subdomain never has to live in tracked wrangler.toml.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const localPath = resolve(root, 'worker/allowed-origins.local')

if (!existsSync(localPath)) {
  console.error(
    [
      'Missing worker/allowed-origins.local.',
      'Create it with one line: your deployed app origin plus local dev/preview, e.g.',
      '  https://ledger.<your-account>.workers.dev,http://localhost:5173,http://localhost:4173',
      'See docs/cloudflare-setup.md §3.',
    ].join('\n'),
  )
  process.exit(1)
}

const origins = readFileSync(localPath, 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .find((line) => line && !line.startsWith('#'))

if (!origins) {
  console.error('worker/allowed-origins.local has no ALLOWED_ORIGIN value (blank or comments only).')
  process.exit(1)
}

console.log(`Deploying ledger-sync with ALLOWED_ORIGIN from worker/allowed-origins.local`)
const result = spawnSync(
  'npx',
  ['wrangler', 'deploy', '-c', 'worker/wrangler.toml', '--var', `ALLOWED_ORIGIN:${origins}`],
  { cwd: root, stdio: 'inherit', shell: true },
)

process.exit(result.status ?? 1)
