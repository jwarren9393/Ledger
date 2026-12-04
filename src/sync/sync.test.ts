import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { db as appDb, deleteRecord, LedgerDB } from '../db/db'
import type { Account, Subscription } from '../db/types'
import { buildBackup, restoreBackup } from '../lib/backup'
import { makeCloud, makeDevice } from '../test/syncHarness'
import { saveSyncConfig, loadSyncConfig } from './configStore'
import { decodeRemote, encodeRemote } from './envelope'
import { sanitizeSnapshot } from './sanitize'
import { readSnapshot, transformLocal, emptySnapshot } from './snapshot'
import { runSync } from './syncEngine'
import { syncNow } from './syncService'

const acct = (id: string, email: string, updatedAt?: number): Account => ({ id, email, createdAt: 1, updatedAt: updatedAt as number })
const sub = (id: string, over: Partial<Subscription> = {}): Subscription => ({
  id, name: id, kind: 'subscription', category: 'Other', status: 'active', costCents: 500, taxCents: 0, cadence: 'monthly', autopay: true, platform: 'Direct merchant', createdAt: 1, updatedAt: 1, ...over,
})
const names = async (d: LedgerDB) => (await d.subscriptions.toArray()).map((s) => s.name).sort()

describe('Dexie v2 schema', () => {
  it('upgrades a v1 database: backfills updatedAt from createdAt and adds the tombstones table', async () => {
    const name = `legacy-${Math.random()}`
    const v1 = new Dexie(name)
    v1.version(1).stores({
      accounts: 'id, email',
      payment_methods: 'id, last4',
      subscriptions: 'id, status, kind, category, nextChargeDate, trialEndDate, paymentMethodId, accountId',
      transactions: 'id, date, type, subscriptionId',
      alerts: 'id, type, date, createdAt, paymentMethodId, &reminderKey',
      settings: 'key',
    })
    await v1.open()
    await v1.table('accounts').add({ id: 'a1', email: 'a@x.com', createdAt: 1234 })
    await v1.table('payment_methods').add({ id: 'p1', network: 'Visa', last4: '0741', createdAt: 2345 })
    await v1.table('subscriptions').add(sub('s1', { updatedAt: 9999, createdAt: 1 }))
    await v1.table('alerts').add({ id: 'al1', type: 'decline', createdAt: 3456, date: '2026-12-01' })
    v1.close()

    const v2 = new LedgerDB(name)
    await v2.open()
    expect(v2.verno).toBe(2)
    expect((await v2.accounts.get('a1'))?.updatedAt).toBe(1234)
    expect((await v2.payment_methods.get('p1'))?.updatedAt).toBe(2345)
    expect((await v2.alerts.get('al1'))?.updatedAt).toBe(3456)
    expect((await v2.subscriptions.get('s1'))?.updatedAt).toBe(9999) // already had one: untouched
    expect(await v2.tombstones.count()).toBe(0)
    v2.close()
  })
})

describe('updatedAt + tombstones are maintained automatically', () => {
  it('stamps new rows, bumps edited rows, and leaves sync-engine writes alone', async () => {
    const d = await makeDevice()
    await d.accounts.add({ id: 'a', email: 'a@x.com', createdAt: 1 } as Account) // writer forgot updatedAt
    const created = (await d.accounts.get('a'))!.updatedAt
    expect(created).toBeGreaterThan(1_000_000_000_000)

    await new Promise((r) => setTimeout(r, 5))
    await d.accounts.update('a', { label: 'x' })
    expect((await d.accounts.get('a'))!.updatedAt).toBeGreaterThan(created)

    await transformLocal(d, (local) => ({ ...local, accounts: [{ ...local.accounts[0], label: 'from-sync', updatedAt: 42 }] }))
    const row = (await d.accounts.get('a'))!
    expect(row).toMatchObject({ label: 'from-sync', updatedAt: 42 }) // the engine's timestamp survived
    d.close()
  })

  it('deleteRecord removes the row and remembers the deletion atomically', async () => {
    const d = await makeDevice()
    await d.subscriptions.add(sub('s'))
    await deleteRecord('subscriptions', 's', d)
    expect(await d.subscriptions.count()).toBe(0)
    expect(await d.tombstones.toArray()).toMatchObject([{ id: 'subscriptions:s', table: 'subscriptions', rowId: 's' }])
    d.close()
  })
})

describe('two devices through the real Worker', () => {
  it('first sync uploads, the second device downloads, an empty install uploads nothing', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    const b = await makeDevice()

    const emptyRun = await runSync(b, { passphrase: '', transport: cloud.transport() })
    expect(emptyRun).toMatchObject({ uploaded: false, remoteWasEmpty: true })
    expect(cloud.stored()).toBeNull()

    await a.subscriptions.add(sub('s1', { name: 'Netflix' }))
    await a.accounts.add(acct('acc', 'me@x.com', 5))
    expect(await runSync(a, { passphrase: '', transport: cloud.transport() })).toMatchObject({ uploaded: true, remoteWasEmpty: true })

    const down = await runSync(b, { passphrase: '', transport: cloud.transport() })
    expect(down).toMatchObject({ uploaded: false, pulled: 2 })
    expect(await names(b)).toEqual(['Netflix'])
    expect((await b.accounts.get('acc'))?.updatedAt).toBe(5) // timestamps travel unchanged

    // nothing changed → a repeat sync is a no-op (no upload)
    expect(await runSync(b, { passphrase: '', transport: cloud.transport() })).toMatchObject({ uploaded: false, pulled: 0, removed: 0 })
    a.close()
    b.close()
  })

  it('a deletion on one device is never resurrected by the other', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    const b = await makeDevice()
    await a.subscriptions.bulkAdd([sub('keep'), sub('gone')])
    await runSync(a, { passphrase: '', transport: cloud.transport() })
    await runSync(b, { passphrase: '', transport: cloud.transport() })
    expect(await names(b)).toEqual(['gone', 'keep'])

    await deleteRecord('subscriptions', 'gone', a)
    await runSync(a, { passphrase: '', transport: cloud.transport() })
    const res = await runSync(b, { passphrase: '', transport: cloud.transport() })
    expect(res.removed).toBe(1)
    expect(await names(b)).toEqual(['keep'])

    // B syncs again, A syncs again: still gone everywhere, and the stored file carries the tombstone
    await runSync(b, { passphrase: '', transport: cloud.transport() })
    await runSync(a, { passphrase: '', transport: cloud.transport() })
    expect(await names(a)).toEqual(['keep'])
    expect(await names(b)).toEqual(['keep'])
    expect(JSON.parse(cloud.stored()!).data.tombstones).toMatchObject([{ id: 'subscriptions:gone' }])
    a.close()
    b.close()
  })

  it('offline edits on both devices: the newest edit wins per item, other items merge', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    const b = await makeDevice()
    await a.subscriptions.bulkAdd([sub('x', { name: 'X-original' }), sub('y', { name: 'Y-original' })])
    await runSync(a, { passphrase: '', transport: cloud.transport() })
    await runSync(b, { passphrase: '', transport: cloud.transport() })

    await a.subscriptions.update('x', { name: 'X-from-A' })
    await new Promise((r) => setTimeout(r, 5))
    await b.subscriptions.update('x', { name: 'X-from-B' }) // later → wins
    await b.subscriptions.update('y', { name: 'Y-from-B' })
    await a.subscriptions.add(sub('z', { name: 'Z-from-A' }))

    await runSync(a, { passphrase: '', transport: cloud.transport() })
    await runSync(b, { passphrase: '', transport: cloud.transport() })
    await runSync(a, { passphrase: '', transport: cloud.transport() })
    expect(await names(a)).toEqual(['X-from-B', 'Y-from-B', 'Z-from-A'])
    expect(await names(b)).toEqual(['X-from-B', 'Y-from-B', 'Z-from-A'])
    a.close()
    b.close()
  })

  it('retries when another device uploads between our download and upload (412)', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    const b = await makeDevice()
    await a.subscriptions.add(sub('base', { name: 'Base' }))
    await runSync(a, { passphrase: '', transport: cloud.transport() })

    await a.subscriptions.add(sub('from-a', { name: 'From-A' }))
    await b.subscriptions.add(sub('from-b', { name: 'From-B' }))
    // After A downloads but before A uploads, B syncs first → A's PUT is stale.
    cloud.interceptNextPut(async () => void (await runSync(b, { passphrase: '', transport: cloud.transport() })))
    const result = await runSync(a, { passphrase: '', transport: cloud.transport() })

    expect(result.uploaded).toBe(true)
    expect(cloud.requests.filter((r) => r.status === 412)).toHaveLength(1)
    expect(await names(a)).toEqual(['Base', 'From-A', 'From-B'])
    await runSync(b, { passphrase: '', transport: cloud.transport() })
    expect(await names(b)).toEqual(['Base', 'From-A', 'From-B'])
    a.close()
    b.close()
  })

  it('gives up with a clear error if the cloud keeps changing', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    await a.subscriptions.add(sub('s'))
    const transport = cloud.transport()
    const stubborn = { ...transport, push: async () => ({ ok: false as const, reason: 'conflict' as const }) }
    await expect(runSync(a, { passphrase: '', transport: stubborn, maxAttempts: 2 })).rejects.toMatchObject({ code: 'conflict' })
    a.close()
  })
})

describe('encryption and secrets', () => {
  it('with a passphrase the cloud only holds ciphertext; the right passphrase reads it, wrong/missing ones fail clearly', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    const b = await makeDevice()
    await a.subscriptions.add(sub('s', { name: 'Very Secret Streaming Service' }))
    await runSync(a, { passphrase: 'correct horse', transport: cloud.transport() })

    const stored = cloud.stored()!
    expect(stored).not.toContain('Very Secret')
    expect(JSON.parse(stored)).toMatchObject({ format: 'ledger-sync-encrypted', kdf: 'PBKDF2-SHA256' })

    await expect(runSync(b, { passphrase: '', transport: cloud.transport() })).rejects.toMatchObject({ code: 'needs-passphrase' })
    await expect(runSync(b, { passphrase: 'wrong', transport: cloud.transport() })).rejects.toMatchObject({ code: 'wrong-passphrase' })
    await runSync(b, { passphrase: 'correct horse', transport: cloud.transport() })
    expect(await names(b)).toEqual(['Very Secret Streaming Service'])
    a.close()
    b.close()
  }, 30_000)

  it('never uploads settings: the vision key and the sync token stay on the device', async () => {
    const cloud = makeCloud()
    const a = await makeDevice()
    await a.settings.put({ key: 'vision', value: { enabled: true, apiKey: 'sk-SUPER-SECRET' } })
    await saveSyncConfig(a, { enabled: true, workerUrl: 'https://x.workers.dev', token: 'tok-SECRET', passphrase: 'pass-SECRET' })
    await a.settings.put({ key: 'notifyHour', value: 7 })
    await a.subscriptions.add(sub('s'))
    await runSync(a, { passphrase: '', transport: cloud.transport() })
    const stored = cloud.stored()!
    for (const secret of ['sk-SUPER-SECRET', 'tok-SECRET', 'pass-SECRET', 'notifyHour']) expect(stored).not.toContain(secret)
    expect(JSON.parse(stored).data.settings).toBeUndefined()
    a.close()
  })

  it('JSON backups exclude the sync settings and restoring a file cannot repoint sync', async () => {
    await appDb.settings.clear()
    await saveSyncConfig(appDb, { enabled: true, workerUrl: 'https://mine.workers.dev', token: 'my-token', passphrase: 'my-pass' })
    await appDb.settings.put({ key: 'vision', value: { apiKey: 'sk-1' } })
    const backup = await buildBackup()
    expect(JSON.stringify(backup)).not.toMatch(/my-token|my-pass|sk-1/)

    const hostile = JSON.parse(JSON.stringify(backup))
    hostile.data.settings = [{ key: 'sync', value: { enabled: true, workerUrl: 'https://evil.example', token: 'x' } }, { key: 'notifyHour', value: 6 }]
    await restoreBackup(hostile, 'merge')
    await restoreBackup(hostile, 'replace')
    expect((await loadSyncConfig(appDb)).workerUrl).toBe('https://mine.workers.dev')
    expect((await appDb.settings.get('notifyHour'))?.value).toBe(6)
    await appDb.settings.clear()
  })

  it('the envelope round-trips and rejects foreign / newer files', async () => {
    const snapshot = { ...emptySnapshot(), accounts: [acct('a', 'a@x.com', 7)] }
    expect((await decodeRemote(await encodeRemote(snapshot, ''), '')).accounts).toEqual(snapshot.accounts)
    await expect(decodeRemote('{"app":"other","data":{}}', '')).rejects.toMatchObject({ code: 'bad-remote' })
    await expect(decodeRemote('nope', '')).rejects.toMatchObject({ code: 'bad-remote' })
    await expect(decodeRemote(JSON.stringify({ app: 'ledger', schemaVersion: 99, data: {} }), '')).rejects.toMatchObject({ code: 'bad-remote' })
  })
})

describe('untrusted data is sanitised', () => {
  it('drops script URLs, unknown fields, impossible values and long card numbers', () => {
    const { snapshot, dropped } = sanitizeSnapshot({
      accounts: [{ id: 'a', email: 'a@x.com', createdAt: 1, evil: '<script>' }],
      payment_methods: [{ id: 'ok', network: 'Visa', last4: '0741', createdAt: 1 }, { id: 'pan', network: 'Visa', last4: '4111111111111111', createdAt: 1 }],
      subscriptions: [
        { id: 's1', name: 'Bad link', status: 'active', cadence: 'monthly', costCents: 100.4, manageUrl: 'javascript:alert(1)', category: 'Nonsense', nextChargeDate: 'tomorrow', createdAt: 1 },
        { id: 's2', name: 'Fine', status: 'active', cadence: 'monthly', costCents: 100, manageUrl: 'https://example.com/manage', createdAt: 1, updatedAt: 9 },
        { id: 's3', name: 'No cost', status: 'active', cadence: 'monthly', createdAt: 1 },
      ],
      transactions: [{ id: 't', type: 'expense', description: 'x', amountCents: 1, date: '2026-13-99-x', createdAt: 1 }],
      alerts: [],
    })
    expect(snapshot.accounts[0]).not.toHaveProperty('evil')
    expect(snapshot.payment_methods.map((p) => p.id)).toEqual(['ok'])
    const s1 = snapshot.subscriptions.find((s) => s.id === 's1')!
    expect(s1.manageUrl).toBeUndefined()
    expect(s1.category).toBe('Other')
    expect(s1.nextChargeDate).toBeUndefined()
    expect(s1.costCents).toBe(100)
    expect(s1.updatedAt).toBe(1) // v1 data without updatedAt falls back to createdAt
    expect(snapshot.subscriptions.find((s) => s.id === 's2')?.manageUrl).toBe('https://example.com/manage')
    expect(snapshot.subscriptions.map((s) => s.id).sort()).toEqual(['s1', 's2'])
    expect(snapshot.transactions).toEqual([])
    expect(dropped).toBe(3)
    expect(() => sanitizeSnapshot({ accounts: 'nope' })).toThrow()
  })
})

describe('syncNow (the service the UI and auto-sync call)', () => {
  it('is dormant by default and never touches the network until enabled', async () => {
    const cloud = makeCloud()
    const d = await makeDevice()
    await d.subscriptions.add(sub('s'))
    expect(await syncNow(d, (_u, t) => cloud.transport(t))).toEqual({ status: 'dormant' })
    await saveSyncConfig(d, { workerUrl: 'https://sync.example.workers.dev', token: 'test-token-123', enabled: false })
    expect(await syncNow(d, (_u, t) => cloud.transport(t))).toEqual({ status: 'dormant' })
    expect(cloud.requests).toHaveLength(0)
    d.close()
  })

  it('syncs when enabled and records the outcome; a wrong token is recorded as an error', async () => {
    const cloud = makeCloud()
    const d = await makeDevice()
    await d.subscriptions.add(sub('s'))
    await saveSyncConfig(d, { workerUrl: 'https://sync.example.workers.dev', token: 'test-token-123', enabled: true })
    const report = await syncNow(d, (_u, t) => cloud.transport(t))
    expect(report).toMatchObject({ status: 'ok', result: { uploaded: true } })
    const cfg = await loadSyncConfig(d)
    expect(cfg.lastError).toBeNull()
    expect(cfg.lastSummary).toMatchObject({ uploaded: true, total: 1 })
    expect(cfg.lastSyncedAt).toBeGreaterThan(0)

    await saveSyncConfig(d, { token: 'wrong' })
    const bad = await syncNow(d, (_u, t) => cloud.transport(t))
    expect(bad).toMatchObject({ status: 'error' })
    expect((await loadSyncConfig(d)).lastError).toMatch(/token/i)
    expect((await readSnapshot(d)).subscriptions).toHaveLength(1) // local data untouched by the failure
    d.close()
  })
})
