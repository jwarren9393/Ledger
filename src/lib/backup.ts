import { db } from '../db/db'
import { SCHEMA_VERSION, type BackupFile } from '../db/types'

/** Settings keys that hold secrets and are excluded from backups unless asked. */
const SECRET_SETTINGS = new Set(['vision'])

export async function buildBackup(includeSecrets = false): Promise<BackupFile> {
  const [accounts, payment_methods, subscriptions, transactions, alerts, settings] = await Promise.all([
    db.accounts.toArray(),
    db.payment_methods.toArray(),
    db.subscriptions.toArray(),
    db.transactions.toArray(),
    db.alerts.toArray(),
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
}

export async function restoreBackup(raw: unknown, mode: RestoreMode): Promise<RestoreResult> {
  const b = validateBackup(raw)
  const d = b.data
  await db.transaction(
    'rw',
    [db.accounts, db.payment_methods, db.subscriptions, db.transactions, db.alerts, db.settings],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          db.accounts.clear(),
          db.payment_methods.clear(),
          db.subscriptions.clear(),
          db.transactions.clear(),
          db.alerts.clear(),
          // keep local-only secrets (BYOK key) when replacing
          db.settings.where('key').noneOf([...SECRET_SETTINGS]).delete(),
        ])
      }
      await db.accounts.bulkPut(d.accounts)
      await db.payment_methods.bulkPut(d.payment_methods)
      await db.subscriptions.bulkPut(d.subscriptions)
      await db.transactions.bulkPut(d.transactions)
      // reminder rows are de-dup records; skip those whose key already exists to avoid unique violations
      const existing = new Set((await db.alerts.toArray()).map((a) => a.reminderKey).filter(Boolean))
      await db.alerts.bulkPut(d.alerts.filter((a) => !a.reminderKey || !existing.has(a.reminderKey)))
      if (d.settings?.length) await db.settings.bulkPut(d.settings)
    },
  )
  return {
    accounts: d.accounts.length,
    payment_methods: d.payment_methods.length,
    subscriptions: d.subscriptions.length,
    transactions: d.transactions.length,
    alerts: d.alerts.length,
  }
}

export async function wipeAll(): Promise<void> {
  await Promise.all([
    db.accounts.clear(),
    db.payment_methods.clear(),
    db.subscriptions.clear(),
    db.transactions.clear(),
    db.alerts.clear(),
  ])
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
