import { describe, expect, it } from 'vitest'
import type { Account, AlertEntry, Subscription, Tombstone } from '../db/types'
import { diffCounts, mergeSnapshots, replaceSnapshot, snapshotsEqual } from './merge'
import { emptySnapshot, type Snapshot } from './snapshot'

const acct = (id: string, updatedAt: number, email = `${id}@x.com`): Account => ({ id, email, createdAt: 1, updatedAt })
const sub = (id: string, updatedAt: number, name = id): Subscription => ({
  id, name, kind: 'subscription', category: 'Other', status: 'active', costCents: 100, taxCents: 0, cadence: 'monthly', autopay: true, platform: 'Direct merchant', createdAt: 1, updatedAt,
})
const reminder = (id: string, key: string, updatedAt: number): AlertEntry => ({ id, type: 'reminder', createdAt: 1, updatedAt, date: '2026-12-03', reminderKey: key })
const tomb = (table: Tombstone['table'], rowId: string, deletedAt: number): Tombstone => ({ id: `${table}:${rowId}`, table, rowId, deletedAt })
const snap = (p: Partial<Snapshot>): Snapshot => ({ ...emptySnapshot(), ...p })

describe('merge: newest edit wins', () => {
  it('takes the copy with the later updatedAt, keeps local on a tie, keeps rows only one side has', () => {
    const local = snap({ accounts: [acct('a', 100, 'local@x.com'), acct('only-local', 5)] })
    const incoming = snap({ accounts: [acct('a', 200, 'remote@x.com'), acct('only-remote', 5)] })
    const m = mergeSnapshots(local, incoming)
    expect(m.accounts.find((a) => a.id === 'a')?.email).toBe('remote@x.com')
    expect(m.accounts.map((a) => a.id).sort()).toEqual(['a', 'only-local', 'only-remote'])

    const tie = mergeSnapshots(snap({ accounts: [acct('a', 100, 'local@x.com')] }), snap({ accounts: [acct('a', 100, 'remote@x.com')] }))
    expect(tie.accounts[0].email).toBe('local@x.com')
  })

  it('is idempotent and order-independent when there are no ties', () => {
    const a = snap({ subscriptions: [sub('s1', 10), sub('s2', 30, 'new')], tombstones: [tomb('accounts', 'gone', 50)] })
    const b = snap({ subscriptions: [sub('s1', 20, 'edited'), sub('s3', 5)], accounts: [acct('gone', 40)] })
    const ab = mergeSnapshots(a, b)
    expect(snapshotsEqual(ab, mergeSnapshots(b, a))).toBe(true)
    expect(snapshotsEqual(ab, mergeSnapshots(ab, b))).toBe(true)
    expect(snapshotsEqual(ab, mergeSnapshots(ab, a))).toBe(true)
  })
})

describe('merge: tombstones never resurrect deletions', () => {
  it('a deletion beats an older (or equal-time) copy of the row, and is kept', () => {
    const m = mergeSnapshots(snap({ subscriptions: [sub('s', 100)] }), snap({ tombstones: [tomb('subscriptions', 's', 200)] }))
    expect(m.subscriptions).toEqual([])
    expect(m.tombstones).toEqual([tomb('subscriptions', 's', 200)])
    const equal = mergeSnapshots(snap({ subscriptions: [sub('s', 200)] }), snap({ tombstones: [tomb('subscriptions', 's', 200)] }))
    expect(equal.subscriptions).toEqual([])
  })

  it('works in both directions (local deletion vs remote copy)', () => {
    const m = mergeSnapshots(snap({ tombstones: [tomb('transactions', 't', 300)] }), snap({ transactions: [{ id: 't', type: 'expense', description: 'x', amountCents: 1, date: '2026-12-01', createdAt: 1, updatedAt: 100 }] }))
    expect(m.transactions).toEqual([])
  })

  it('an edit made AFTER the deletion wins, and the tombstone is dropped', () => {
    const m = mergeSnapshots(snap({ subscriptions: [sub('s', 500, 'edited later')] }), snap({ tombstones: [tomb('subscriptions', 's', 200)] }))
    expect(m.subscriptions.map((s) => s.name)).toEqual(['edited later'])
    expect(m.tombstones).toEqual([])
  })

  it('keeps the latest deletion time and scopes tombstones to their own table', () => {
    const m = mergeSnapshots(snap({ tombstones: [tomb('accounts', 'x', 10)] }), snap({ tombstones: [tomb('accounts', 'x', 99)], subscriptions: [sub('x', 5)] }))
    expect(m.tombstones).toEqual([tomb('accounts', 'x', 99)])
    expect(m.subscriptions.map((s) => s.id)).toEqual(['x']) // an "accounts:x" tombstone must not delete subscription "x"
  })
})

describe('merge: reminder rows (unique reminderKey)', () => {
  it('two devices that created the same reminder independently end up with one row', () => {
    const m = mergeSnapshots(snap({ alerts: [reminder('r-local', 'k1', 10)] }), snap({ alerts: [reminder('r-remote', 'k1', 20), reminder('other', 'k2', 1)] }))
    const keys = m.alerts.map((a) => a.reminderKey).sort()
    expect(keys).toEqual(['k1', 'k2'])
    expect(m.alerts.find((a) => a.reminderKey === 'k1')?.id).toBe('r-remote')
  })
})

describe('replace + counts', () => {
  it('replace keeps only the backup rows (stamped now) and remembers what it deleted', () => {
    const local = snap({ accounts: [acct('keep', 1), acct('drop', 1)], tombstones: [tomb('accounts', 'revived', 5)] })
    const backup = snap({ accounts: [acct('keep', 1, 'from-backup'), acct('revived', 1)] })
    const r = replaceSnapshot(local, backup, 1000)
    expect(r.accounts.map((a) => [a.id, a.updatedAt]).sort()).toEqual([['keep', 1000], ['revived', 1000]])
    expect(r.tombstones).toEqual([tomb('accounts', 'drop', 1000)]) // 'revived' tombstone dropped: the backup row wins
    // …and that result survives a merge with the stale remote copy that still has the dropped row
    const merged = mergeSnapshots(r, snap({ accounts: [acct('drop', 1)] }))
    expect(merged.accounts.map((a) => a.id).sort()).toEqual(['keep', 'revived'])
  })

  it('diffCounts reports rows added/changed vs removed (tombstones are not counted)', () => {
    const before = snap({ accounts: [acct('a', 1), acct('b', 1)] })
    const after = snap({ accounts: [acct('a', 2), acct('c', 1)], tombstones: [tomb('accounts', 'b', 9)] })
    expect(diffCounts(before, after)).toEqual({ pulled: 2, removed: 1 })
  })
})
