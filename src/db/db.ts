import Dexie, { type EntityTable } from 'dexie'
import {
  SYNC_TABLES,
  tombstoneId,
  type Account,
  type AlertEntry,
  type PaymentMethod,
  type Setting,
  type Subscription,
  type SyncTable,
  type Tombstone,
  type Transaction,
} from './types'

/**
 * The Dexie database. Imported by BOTH the React app and the service worker
 * (the SW uses it to fire reminders and handle "Mark Paid / Mark Cancelled"
 * notification actions), so this module must stay free of React/DOM imports.
 */
export class LedgerDB extends Dexie {
  accounts!: EntityTable<Account, 'id'>
  payment_methods!: EntityTable<PaymentMethod, 'id'>
  subscriptions!: EntityTable<Subscription, 'id'>
  transactions!: EntityTable<Transaction, 'id'>
  alerts!: EntityTable<AlertEntry, 'id'>
  tombstones!: EntityTable<Tombstone, 'id'>
  settings!: EntityTable<Setting, 'key'>

  constructor(name = 'ledger') {
    super(name)
    // Only indexed fields are listed; everything else is stored as-is.
    // NEVER edit version(1): add a new version(n+1) with an upgrade instead.
    const v1 = {
      accounts: 'id, email',
      payment_methods: 'id, last4',
      subscriptions: 'id, status, kind, category, nextChargeDate, trialEndDate, paymentMethodId, accountId',
      transactions: 'id, date, type, subscriptionId',
      alerts: 'id, type, date, createdAt, paymentMethodId, &reminderKey',
      settings: 'key',
    }
    this.version(1).stores(v1)
    // v2 (cloud sync): every synced row carries `updatedAt`; deletions are remembered as tombstones.
    this.version(2)
      .stores({ ...v1, tombstones: 'id, table, deletedAt' })
      .upgrade(async (tx) => {
        markSyncTransaction(tx) // the hooks below must not overwrite the timestamps we backfill here
        const now = Date.now()
        for (const name of SYNC_TABLES) {
          await tx
            .table(name)
            .toCollection()
            .modify((row: { updatedAt?: unknown; createdAt?: unknown }) => {
              if (typeof row.updatedAt !== 'number') row.updatedAt = typeof row.createdAt === 'number' ? row.createdAt : now
            })
        }
      })

    // Keep `updatedAt` honest no matter which code path writes (forms, service worker, CSV import…).
    // Writes made BY the sync engine carry their own timestamps and are flagged to skip this.
    for (const name of SYNC_TABLES) {
      const table = this.table(name)
      table.hook('creating', (_key, obj: { updatedAt?: unknown }, tx) => {
        if (isSyncWrite(tx)) return
        if (typeof obj.updatedAt !== 'number') obj.updatedAt = Date.now()
        notifyLocalChange()
      })
      table.hook('updating', (_mods, _key, _obj, tx) => {
        if (isSyncWrite(tx)) return undefined
        notifyLocalChange()
        return { updatedAt: Date.now() }
      })
    }
  }
}

export const db = new LedgerDB()

// ---------------------------------------------------------------------------------------------
// Sync-write flag + local-change notifications (UI-free: the service worker imports this module)
// ---------------------------------------------------------------------------------------------

interface FlaggedTransaction {
  ledgerSync?: boolean
}

/** Marks a Dexie transaction as written by the sync engine (it keeps the incoming `updatedAt`s). */
export function markSyncTransaction(tx: unknown): void {
  ;(tx as FlaggedTransaction).ledgerSync = true
}

function isSyncWrite(tx: unknown): boolean {
  return Boolean(tx && (tx as FlaggedTransaction).ledgerSync)
}

const changeListeners = new Set<() => void>()

/** Subscribe to "the user changed local data" (never fires for writes made by the sync engine). */
export function onLocalChange(listener: () => void): () => void {
  changeListeners.add(listener)
  return () => void changeListeners.delete(listener)
}

export function notifyLocalChange(): void {
  for (const l of changeListeners) {
    try {
      l()
    } catch {
      /* a listener must never break a database write */
    }
  }
}

/**
 * Delete one row from a synced table AND remember the deletion, atomically.
 * Always use this instead of `table.delete()` — a bare delete would be resurrected by the next sync.
 */
export async function deleteRecord(table: SyncTable, id: string, database: LedgerDB = db): Promise<void> {
  await deleteRecords(table, [id], database)
}

export async function deleteRecords(table: SyncTable, ids: string[], database: LedgerDB = db): Promise<void> {
  if (ids.length === 0) return
  const now = Date.now()
  await database.transaction('rw', [database.table(table), database.tombstones], async () => {
    await database.table(table).bulkDelete(ids)
    await database.tombstones.bulkPut(ids.map((rowId) => ({ id: tombstoneId(table, rowId), table, rowId, deletedAt: now })))
  })
  notifyLocalChange()
}
