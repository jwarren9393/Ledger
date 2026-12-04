/**
 * Cloud sync settings. Stored in IndexedDB at `settings['sync']` and nowhere else: the token and
 * passphrase are secrets, so they are excluded from JSON backups (`SECRET_SETTINGS`) and never leave
 * the device except to talk to the owner's own Worker. Dormant by default: nothing runs until the
 * owner fills this in AND switches it on.
 */

export const SYNC_SETTING_KEY = 'sync'

/** What the last successful sync did (shown in Settings). */
export interface SyncSummary {
  /** Rows (any table) that were new or changed on this device because of the sync. */
  pulled: number
  /** Rows removed on this device because they were deleted elsewhere. */
  removed: number
  /** Did this sync upload a newer snapshot to the cloud? */
  uploaded: boolean
  /** Rows in the snapshot after the sync. */
  total: number
}

export interface SyncConfig {
  /** Master switch. While `false` nothing runs and nothing is uploaded. */
  enabled: boolean
  /** Address of the owner's Worker, e.g. `https://ledger-sync.you.workers.dev`. */
  workerUrl: string
  /** Shared secret that the Worker checks (`SYNC_TOKEN` there). */
  token: string
  /** Optional. When set, the snapshot is encrypted on this device before upload. */
  passphrase: string
  lastSyncedAt: number | null
  lastError: string | null
  lastSummary: SyncSummary | null
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  enabled: false,
  workerUrl: '',
  token: '',
  passphrase: '',
  lastSyncedAt: null,
  lastError: null,
  lastSummary: null,
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

function normalizeSummary(raw: unknown): SyncSummary | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  return { pulled: count(r.pulled), removed: count(r.removed), uploaded: r.uploaded === true, total: count(r.total) }
}

/** Turns whatever is stored (possibly missing or damaged) into a complete config. */
export function normalizeSyncConfig(raw: unknown): SyncConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SYNC_CONFIG }
  const r = raw as Record<string, unknown>
  return {
    enabled: r.enabled === true,
    workerUrl: str(r.workerUrl),
    token: str(r.token),
    passphrase: str(r.passphrase),
    lastSyncedAt: typeof r.lastSyncedAt === 'number' && Number.isFinite(r.lastSyncedAt) ? r.lastSyncedAt : null,
    lastError: typeof r.lastError === 'string' && r.lastError ? r.lastError : null,
    lastSummary: normalizeSummary(r.lastSummary),
  }
}

export type UrlCheck = { ok: true; url: string } | { ok: false; message: string }

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Cleans up the Worker address the owner typed. `https` is required (the token travels with every
 * request); plain `http` is only accepted for this computer (the dev test server).
 */
export function normalizeWorkerUrl(input: string): UrlCheck {
  const text = input.trim()
  if (!text) return { ok: false, message: 'Enter the address of your sync Worker.' }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return { ok: false, message: 'That does not look like a web address.' }
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    return { ok: false, message: 'The Worker address must start with https:// (plain http is only allowed for localhost).' }
  }
  if (url.username || url.password) return { ok: false, message: 'Do not put a user name or password in the address.' }
  const path = url.pathname.replace(/\/+$/, '')
  return { ok: true, url: `${url.origin}${path}` }
}

/** True only when sync is switched on AND fully set up. Everything else is "dormant". */
export function isSyncReady(config: SyncConfig): boolean {
  return config.enabled && config.token.trim().length > 0 && normalizeWorkerUrl(config.workerUrl).ok
}
