import { db, markSyncTransaction, notifyLocalChange } from '../db/db'
import { SCHEMA_VERSION, type BackupFile } from '../db/types'
import { SYNC_SETTING_KEY } from '../sync/config'
import { mergeSnapshots, replaceSnapshot } from '../sync/merge'
import { sanitizeSnapshot } from '../sync/sanitize'
import { applySnapshotInTx, emptySnapshot, readSnapshotInTx, transformLocal } from '../sync/snapshot'

/**
 * Settings keys that hold secrets (BYOK vision key, cloud-sync token/passphrase). They are excluded
 * from backups, ignored when restoring a file (a hand-edited backup must not be able to repoint
 * sync), and survive "Replace".
 */
const SECRET_SETTINGS = new Set(['vision', SYNC_SETTING_KEY])

export async function buildBackup(includeSecrets = false): Promise<BackupFile> {
  const [accounts, payment_methods, subscriptions, transactions, alerts, tombstones, settings] = await Promise.all([
    db.accounts.toArray(),
    db.payment_methods.toArray(),
    db.subscriptions.toArray(),
    db.transactions.toArray(),
    db.alerts.toArray(),
    db.tombstones.toArray(),
    db.settings.toArray(),
  ])
  return {
    app: 'ledger',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      accounts,
      payment_methods,
      subscriptions,
      transactions,
      alerts,
      tombstones,
      settings: includeSecrets ? settings : settings.filter((s) => !SECRET_SETTINGS.has(s.key)),
    },
  }
}

export type RestoreMode = 'replace' | 'merge'

export function validateBackup(raw: unknown): BackupFile {
  const b = raw as Partial<BackupFile> | null
  if (!b || b.app !== 'ledger' || typeof b.data !== 'object' || !b.data) throw new Error('This is not a Ledger backup file.')
  if (typeof b.schemaVersion === 'number' && b.schemaVersion > SCHEMA_VERSION)
    throw new Error('This backup was made by a newer version of Ledger. Update the app and try again.')
  const d = b.data
  for (const k of ['accounts', 'payment_methods', 'subscriptions', 'transactions', 'alerts'] as const) {
    if (!Array.isArray(d[k])) throw new Error(`Backup is missing "${k}".`)
  }
  return b as BackupFile
}

export interface RestoreResult {
  accounts: number
  payment_methods: number
  subscriptions: number
  transactions: number
  alerts: number
  /** Rows in the file that could not be repaired and were skipped. */
  skipped: number
}

/**
 * **Merge** = "newest edit wins" per row (the same rules as cloud sync; deletions in the file are
 * honoured, rows only on this device are kept). **Replace** = this device becomes the file: rows not
 * in the file are deleted (and remembered as deletions so cloud sync does not bring them back).
 * Everything runs in one transaction. Untrusted data is sanitised first.
 */
export async function restoreBackup(raw: unknown, mode: RestoreMode): Promise<RestoreResult> {
  const b = validateBackup(raw)
  const { snapshot: incoming, dropped } = sanitizeSnapshot(b.data)
  await db.transaction(
    'rw',
    [db.accounts, db.payment_methods, db.subscriptions, db.transactions, db.alerts, db.tombstones, db.settings],
    async (tx) => {
      markSyncTransaction(tx) // rows keep the timestamps computed by the merge/replace rules
      const local = await readSnapshotInTx(db)
      const target = mode === 'replace' ? replaceSnapshot(local, incoming, Date.now()) : mergeSnapshots(local, incoming)
      await applySnapshotInTx(db, local, target)
      // keep local-only secrets (BYOK key, sync credentials) when replacing
      if (mode === 'replace') await db.settings.where('key').noneOf([...SECRET_SETTINGS]).delete()
      const settings = (b.data.settings ?? []).filter((s) => s && typeof s.key === 'string' && !SECRET_SETTINGS.has(s.key))
      if (settings.length) await db.settings.bulkPut(settings)
    },
  )
  notifyLocalChange()
  return {
    accounts: incoming.accounts.length,
    payment_methods: incoming.payment_methods.length,
    subscriptions: incoming.subscriptions.length,
    transactions: incoming.transactions.length,
    alerts: incoming.alerts.length,
    skipped: dropped,
  }
}

/** Delete every record. Deletions are remembered, so with cloud sync on they spread to other devices too. */
export async function wipeAll(): Promise<void> {
  await transformLocal(db, (local) => replaceSnapshot(local, emptySnapshot(), Date.now()))
  notifyLocalChange()
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
