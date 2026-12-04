import { useSyncExternalStore } from 'react'
import { db, type LedgerDB } from '../db/db'
import { isSyncReady, normalizeWorkerUrl } from './config'
import { loadSyncConfig, saveSyncConfig } from './configStore'
import { SyncError } from './errors'
import { createHttpTransport, type SyncTransport } from './httpTransport'
import { runSync, type SyncResult } from './syncEngine'

/** The outcome of one "sync now" request. Never throws: problems come back as `status: 'error'`. */
export type SyncReport =
  | { status: 'dormant' } // sync is off or not fully set up → nothing was contacted
  | { status: 'ok'; result: SyncResult }
  | { status: 'error'; message: string }

let running: Promise<SyncReport> | null = null
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach((l) => l())
}

/** True while a sync is in progress (so buttons can show "Syncing…"). */
export function useSyncRunning(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    () => running !== null,
    () => false,
  )
}

/** One sync at a time per tab, and (where supported) per browser, so two tabs never upload at once. */
async function withLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) return task()
  return locks.request('ledger-sync', task)
}

export function describeSyncError(error: unknown): string {
  if (error instanceof SyncError) return error.message
  return error instanceof Error ? `Sync failed: ${error.message}` : 'Sync failed for an unknown reason.'
}

/**
 * Syncs with the owner's Worker — but only if sync is switched on and fully configured.
 * Otherwise returns `dormant` without touching the network, so a fresh install never phones home.
 * Calling it while a sync is running just joins that sync.
 */
export function syncNow(
  database: LedgerDB = db,
  makeTransport: (url: string, token: string) => SyncTransport = createHttpTransport,
): Promise<SyncReport> {
  if (running) return running
  const current = (async (): Promise<SyncReport> => {
    const config = await loadSyncConfig(database)
    if (!isSyncReady(config)) return { status: 'dormant' }
    const url = normalizeWorkerUrl(config.workerUrl)
    if (!url.ok) return { status: 'dormant' }
    try {
      const result = await withLock(() => runSync(database, { passphrase: config.passphrase, transport: makeTransport(url.url, config.token) }))
      await saveSyncConfig(database, {
        lastSyncedAt: result.at,
        lastError: null,
        lastSummary: { pulled: result.pulled, removed: result.removed, uploaded: result.uploaded, total: result.total },
      })
      return { status: 'ok', result }
    } catch (e) {
      const message = describeSyncError(e)
      await saveSyncConfig(database, { lastError: message }).catch(() => undefined)
      return { status: 'error', message }
    }
  })().finally(() => {
    running = null
    notify()
  })
  running = current
  notify()
  return current
}
