import { SYNC_TABLES, tombstoneId, type AlertEntry, type SyncTable, type Tombstone } from '../db/types'
import { stable, type Snapshot } from './snapshot'

/**
 * Combine this device's data with another copy (cloud sync, or a backup file) into one.
 * Pure function: no database, no clock — easy to test.
 *
 * Plain-English rules ("newest edit wins", per row):
 *  1. A row that exists on both sides: the copy with the later `updatedAt` wins. Tie → keep local.
 *  2. Deletions are remembered as tombstones (keep the latest deletion time per row). A row stays
 *     deleted if the deletion happened at or after its last edit; if it was edited AFTER the
 *     deletion, the row survives and the tombstone is dropped (the edit wins).
 *  3. `alerts.reminderKey` is unique: if two different alert rows carry the same key (two devices
 *     created the same reminder independently) only the newest survives.
 */
export function mergeSnapshots(local: Snapshot, incoming: Snapshot): Snapshot {
  // --- tombstones: latest deletion time per (table,row)
  const deletedAt = new Map<string, Tombstone>()
  for (const t of [...local.tombstones, ...incoming.tombstones]) {
    const key = tombstoneId(t.table, t.rowId)
    const mine = deletedAt.get(key)
    if (!mine || t.deletedAt > mine.deletedAt) deletedAt.set(key, { ...t, id: key })
  }

  const out: Snapshot = { accounts: [], payment_methods: [], subscriptions: [], transactions: [], alerts: [], tombstones: [] }

  for (const table of SYNC_TABLES) {
    const rows = new Map<string, { id: string; updatedAt: number }>()
    for (const r of local[table] as Array<{ id: string; updatedAt: number }>) rows.set(r.id, r)
    for (const r of incoming[table] as Array<{ id: string; updatedAt: number }>) {
      const mine = rows.get(r.id)
      if (!mine || r.updatedAt > mine.updatedAt) rows.set(r.id, r)
    }
    for (const t of deletedAt.values()) {
      if (t.table !== table) continue
      const row = rows.get(t.rowId)
      if (row && row.updatedAt > t.deletedAt) {
        deletedAt.delete(tombstoneId(table, t.rowId)) // edited after deletion → the row lives
        continue
      }
      rows.delete(t.rowId)
    }
    ;(out[table] as unknown[]) = [...rows.values()]
  }

  out.alerts = dedupeReminders(out.alerts)
  out.tombstones = [...deletedAt.values()]
  return out
}

/**
 * "Replace everything with this backup": the incoming rows win (stamped `now` so they also beat any
 * older deletion on other devices), and every local row that is not in the backup is deleted + remembered.
 */
export function replaceSnapshot(local: Snapshot, incoming: Snapshot, now: number): Snapshot {
  const out: Snapshot = { accounts: [], payment_methods: [], subscriptions: [], transactions: [], alerts: [], tombstones: [] }
  const tombs = new Map<string, Tombstone>()
  for (const t of [...local.tombstones, ...incoming.tombstones]) {
    const key = tombstoneId(t.table, t.rowId)
    const mine = tombs.get(key)
    if (!mine || t.deletedAt > mine.deletedAt) tombs.set(key, { ...t, id: key })
  }
  for (const table of SYNC_TABLES) {
    const keep = new Set((incoming[table] as Array<{ id: string }>).map((r) => r.id))
    ;(out[table] as unknown[]) = (incoming[table] as Array<{ id: string }>).map((r) => ({ ...r, updatedAt: now }))
    for (const r of local[table] as Array<{ id: string }>) {
      if (!keep.has(r.id)) tombs.set(tombstoneId(table, r.id), { id: tombstoneId(table, r.id), table, rowId: r.id, deletedAt: now })
    }
    for (const id of keep) tombs.delete(tombstoneId(table, id))
  }
  out.alerts = dedupeReminders(out.alerts)
  out.tombstones = [...tombs.values()]
  return out
}

function dedupeReminders(alerts: AlertEntry[]): AlertEntry[] {
  const byKey = new Map<string, AlertEntry>()
  const result: AlertEntry[] = []
  for (const a of alerts) {
    if (!a.reminderKey) {
      result.push(a)
      continue
    }
    const mine = byKey.get(a.reminderKey)
    if (!mine || a.updatedAt > mine.updatedAt || (a.updatedAt === mine.updatedAt && a.id < mine.id)) byKey.set(a.reminderKey, a)
  }
  return [...result, ...byKey.values()]
}

/** What changing `before` into `after` does to the data tables (tombstones are bookkeeping, not counted). */
export function diffCounts(before: Snapshot, after: Snapshot): { pulled: number; removed: number } {
  let pulled = 0
  let removed = 0
  for (const t of SYNC_TABLES) {
    const old = new Map((before[t] as Array<{ id: string }>).map((r) => [r.id, r]))
    const next = new Set<string>()
    for (const r of after[t] as Array<{ id: string }>) {
      next.add(r.id)
      const prev = old.get(r.id)
      if (!prev || stable(prev) !== stable(r)) pulled++
    }
    for (const id of old.keys()) if (!next.has(id)) removed++
  }
  return { pulled, removed }
}

const TABLES_WITH_TOMBSTONES: ReadonlyArray<SyncTable | 'tombstones'> = [...SYNC_TABLES, 'tombstones']

/** True when two snapshots hold exactly the same information (row order / key order do not matter). */
export function snapshotsEqual(a: Snapshot, b: Snapshot): boolean {
  for (const t of TABLES_WITH_TOMBSTONES) {
    const x = [...(a[t] as Array<{ id: string }>)].sort((p, q) => (p.id < q.id ? -1 : 1))
    const y = [...(b[t] as Array<{ id: string }>)].sort((p, q) => (p.id < q.id ? -1 : 1))
    if (x.length !== y.length || stable(x) !== stable(y)) return false
  }
  return true
}
