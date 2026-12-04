import { markSyncTransaction, type LedgerDB } from '../db/db'
import { SCHEMA_VERSION, SYNC_TABLES, type Account, type AlertEntry, type BackupFile, type PaymentMethod, type Subscription, type SyncTable, type Tombstone, type Transaction } from '../db/types'

/**
 * Everything that is synced between devices: the five data tables plus the tombstones.
 * App settings are deliberately NOT part of it (they are per-device; the BYOK `vision` key and the
 * sync credentials themselves must never leave the device).
 */
export interface Snapshot {
  accounts: Account[]
  payment_methods: PaymentMethod[]
  subscriptions: Subscription[]
  transactions: Transaction[]
  alerts: AlertEntry[]
  tombstones: Tombstone[]
}

export const emptySnapshot = (): Snapshot => ({
  accounts: [],
  payment_methods: [],
  subscriptions: [],
  transactions: [],
  alerts: [],
  tombstones: [],
})

export function isEmptySnapshot(s: Snapshot): boolean {
  return SYNC_TABLES.every((t) => s[t].length === 0) && s.tombstones.length === 0
}

export function countRows(s: Snapshot): number {
  return SYNC_TABLES.reduce((n, t) => n + s[t].length, 0)
}

/** Read the current local snapshot (consistent: one read transaction). */
export function readSnapshot(database: LedgerDB): Promise<Snapshot> {
  return database.transaction(
    'r',
    [database.accounts, database.payment_methods, database.subscriptions, database.transactions, database.alerts, database.tombstones],
    () => readSnapshotInTx(database),
  )
}

/** Same as `readSnapshot` but for use inside a caller's transaction that already covers every table. */
export async function readSnapshotInTx(database: LedgerDB): Promise<Snapshot> {
  const [accounts, payment_methods, subscriptions, transactions, alerts, tombstones] = await Promise.all([
    database.accounts.toArray(),
    database.payment_methods.toArray(),
    database.subscriptions.toArray(),
    database.transactions.toArray(),
    database.alerts.toArray(),
    database.tombstones.toArray(),
  ])
  return { accounts, payment_methods, subscriptions, transactions, alerts, tombstones }
}

/**
 * Make the local database equal to `target`, inside a transaction the caller opened with all six
 * tables. Rows are deleted BEFORE rows are written so the unique `alerts.reminderKey` index can
 * never be violated mid-way. Unchanged rows are left alone.
 */
export async function applySnapshotInTx(database: LedgerDB, current: Snapshot, target: Snapshot): Promise<void> {
  const tables: Array<SyncTable | 'tombstones'> = [...SYNC_TABLES, 'tombstones']
  const deletes: Array<[SyncTable | 'tombstones', string[]]> = []
  const writes: Array<[SyncTable | 'tombstones', unknown[]]> = []
  for (const name of tables) {
    const have = new Map<string, unknown>((current[name] as Array<{ id: string }>).map((r) => [r.id, r]))
    const want = new Map<string, unknown>((target[name] as Array<{ id: string }>).map((r) => [r.id, r]))
    const gone = [...have.keys()].filter((id) => !want.has(id))
    const changed = [...want.entries()].filter(([id, row]) => !have.has(id) || stable(have.get(id)) !== stable(row)).map(([, row]) => row)
    if (gone.length) deletes.push([name, gone])
    if (changed.length) writes.push([name, changed])
  }
  for (const [name, ids] of deletes) await database.table(name).bulkDelete(ids)
  for (const [name, rows] of writes) await database.table(name).bulkPut(rows)
}

/** Read → compute → write in ONE transaction, flagged so the sync-written rows keep their own `updatedAt`. */
export function transformLocal(database: LedgerDB, compute: (local: Snapshot) => Snapshot | null): Promise<{ before: Snapshot; after: Snapshot }> {
  return database.transaction(
    'rw',
    [database.accounts, database.payment_methods, database.subscriptions, database.transactions, database.alerts, database.tombstones],
    async (tx) => {
      markSyncTransaction(tx)
      const before = await readSnapshotInTx(database)
      const target = compute(before)
      if (target) await applySnapshotInTx(database, before, target)
      return { before, after: target ?? before }
    },
  )
}

/** The synced data in the same shape as a JSON backup, so a stored snapshot is also a restorable backup. */
export function snapshotToBackup(s: Snapshot): BackupFile {
  return {
    app: 'ledger',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      accounts: s.accounts,
      payment_methods: s.payment_methods,
      subscriptions: s.subscriptions,
      transactions: s.transactions,
      alerts: s.alerts,
      tombstones: s.tombstones,
    },
  }
}

/** JSON.stringify with sorted keys so equal records compare equal regardless of key order. */
export function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
    }
    return v
  })
}
