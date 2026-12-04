import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../db/db'
import type { Subscription } from '../db/types'
import { advanceByCadence, daysBetween } from './dates'
import { monthlyCashflow, monthlyCents, simulateSavings, summarizeBurn } from './finance'
import { buildNotification, collectBanner, collectDue } from './reminders'
import { runReminderCheck } from './reminderRunner'
import { markCancelled, markPaid } from './actions'
import { buildBackup, restoreBackup } from './backup'
import { importSubscriptionsCsv, importTransactionsCsv, subscriptionsToCsv, transactionsToCsv } from './csv'
import { seedSample } from '../db/seed'

const mk = (o: Partial<Subscription>): Subscription => ({
  id: o.id ?? Math.random().toString(36).slice(2),
  name: 'X',
  kind: 'subscription',
  category: 'Digital Subscriptions',
  status: 'active',
  costCents: 1000,
  taxCents: 0,
  cadence: 'monthly',
  autopay: true,
  platform: 'Direct merchant',
  createdAt: 0,
  updatedAt: 0,
  ...o,
})

describe('dates', () => {
  it('advances by cadence', () => {
    expect(advanceByCadence('2026-12-03', 'monthly')).toBe('2027-01-03')
    expect(advanceByCadence('2026-12-03', 'annual')).toBe('2027-12-03')
    expect(advanceByCadence('2026-11-30', 'quarterly')).toBe('2027-02-28')
    expect(daysBetween('2026-12-03', '2026-12-04')).toBe(1)
  })
})

describe('finance', () => {
  it('normalises cadence to monthly cents', () => {
    expect(monthlyCents(mk({ costCents: 12000, taxCents: 0, cadence: 'annual' }))).toBe(1000)
    expect(monthlyCents(mk({ costCents: 3000, taxCents: 0, cadence: 'quarterly' }))).toBe(1000)
    expect(monthlyCents(mk({ costCents: 1000, taxCents: 80 }))).toBe(1080)
  })

  it('separates billed vs trial conversions and ignores promos/cancelled', () => {
    const subs = [
      mk({ costCents: 1000 }),
      mk({ costCents: 5000, category: 'Mobile / Utilities', autopay: false, autopayDiscountCents: 300 }),
      mk({ status: 'trial', autoConverts: true, costCents: 800 }),
      mk({ status: 'trial', autoConverts: false, costCents: 9999 }),
      mk({ status: 'cancelled', costCents: 7777 }),
    ]
    const s = summarizeBurn(subs)
    expect(s.billedMonthlyCents).toBe(6000)
    expect(s.trialConversionMonthlyCents).toBe(800)
    expect(s.projectedMonthlyCents).toBe(6800)
    expect(s.byCategory.map((c) => c.category)).toEqual(['Digital Subscriptions', 'Mobile / Utilities'])
    expect(s.autopayDiscountMonthlyCents).toBe(300)
  })

  it('what-if savings are monthly and annual', () => {
    const a = mk({ id: 'a', costCents: 1000 })
    const t = mk({ id: 't', status: 'trial', autoConverts: true, costCents: 500 })
    const r = simulateSavings([a, t], new Set(['a', 't']))
    expect(r.monthlyCents).toBe(1500)
    expect(r.annualCents).toBe(18000)
  })

  it('cashflow: recurring income carries forward, bill payments are not double counted', () => {
    const subs = [mk({ costCents: 20000 })]
    const txns = [
      { id: '1', type: 'income' as const, description: 'Pay', amountCents: 100000, date: '2026-10-01', recurring: true, createdAt: 0, updatedAt: 0 },
      { id: '2', type: 'expense' as const, description: 'Food', amountCents: 15000, date: '2026-12-05', createdAt: 0, updatedAt: 0 },
      { id: '3', type: 'expense' as const, description: 'Food Nov', amountCents: 99999, date: '2026-11-05', createdAt: 0, updatedAt: 0 },
      { id: '4', type: 'bill_payment' as const, description: 'Sub', amountCents: 20000, date: '2026-12-02', createdAt: 0, updatedAt: 0 },
    ]
    const c = monthlyCashflow(txns, subs, '2026-12')
    expect(c.incomeCents).toBe(100000)
    expect(c.fixedCents).toBe(20000)
    expect(c.discretionaryCents).toBe(80000)
    expect(c.oneOffCents).toBe(15000)
    expect(c.netCents).toBe(65000)
    expect(monthlyCashflow(txns, subs, '2026-09').incomeCents).toBe(0)
  })
})

describe('reminders are STRICTLY 1 day before', () => {
  const today = '2026-12-03'
  it('fires only when the due date is tomorrow', () => {
    const subs = [
      mk({ id: 'yesterday', nextChargeDate: '2026-12-02' }),
      mk({ id: 'today', nextChargeDate: '2026-12-03' }),
      mk({ id: 'tomorrow', nextChargeDate: '2026-12-04' }),
      mk({ id: 'in2', nextChargeDate: '2026-12-05' }),
      mk({ id: 'trial-tomorrow', status: 'trial', trialEndDate: '2026-12-04', autoConverts: true }),
      mk({ id: 'trial-in2', status: 'trial', trialEndDate: '2026-12-05' }),
      mk({ id: 'cancelled', status: 'cancelled', nextChargeDate: '2026-12-04' }),
    ]
    expect(collectDue(subs, today).map((d) => d.sub.id).sort()).toEqual(['tomorrow', 'trial-tomorrow'])
  })

  it('labels manual vs autopay and trial kinds', () => {
    const items = collectDue(
      [
        mk({ id: 'm', nextChargeDate: '2026-12-04', autopay: false }),
        mk({ id: 'a', nextChargeDate: '2026-12-04', autopay: true }),
        mk({ id: 't', status: 'trial', trialEndDate: '2026-12-04' }),
      ],
      today,
    )
    const kind = Object.fromEntries(items.map((i) => [i.sub.id, i.kind]))
    expect(kind).toEqual({ m: 'manual-due', a: 'renewal', t: 'trial-end' })
    const trialNote = buildNotification(items.find((i) => i.sub.id === 't')!)
    expect(trialNote.actions.map((a) => a.action)).toEqual(['cancelled'])
    const manualNote = buildNotification(items.find((i) => i.sub.id === 'm')!)
    expect(manualNote.actions.map((a) => a.action)).toEqual(['paid', 'cancelled'])
  })

  it('banner shows today and tomorrow', () => {
    const b = collectBanner([mk({ id: 'a', nextChargeDate: '2026-12-03' }), mk({ id: 'b', nextChargeDate: '2026-12-04' })], today)
    expect(b.today.map((i) => i.sub.id)).toEqual(['a'])
    expect(b.tomorrow.map((i) => i.sub.id)).toEqual(['b'])
  })
})

describe('db-backed flows', () => {
  beforeEach(async () => {
    await Promise.all([db.accounts.clear(), db.payment_methods.clear(), db.subscriptions.clear(), db.transactions.clear(), db.alerts.clear(), db.settings.clear()])
  })

  it('runReminderCheck notifies once per item/date and respects canNotify + hour', async () => {
    const now = new Date(2026, 11, 3, 10, 0)
    await db.subscriptions.bulkAdd([mk({ id: 's1', nextChargeDate: '2026-12-04' }), mk({ id: 's2', nextChargeDate: '2026-12-10' })])
    const shown: string[] = []
    const show = async (n: { title: string }) => void shown.push(n.title)
    expect(await runReminderCheck(show, false, now)).toBe(0)
    expect(await runReminderCheck(show, true, new Date(2026, 11, 3, 6, 0))).toBe(0) // before 9am default
    expect(await runReminderCheck(show, true, now)).toBe(1)
    expect(await runReminderCheck(show, true, now)).toBe(0) // de-duped
    expect(shown).toHaveLength(1)
    // next day the item is due "today" -> must NOT fire (too late)
    expect(await runReminderCheck(show, true, new Date(2026, 11, 4, 10))).toBe(0)
  })

  it('markPaid logs a payment and advances the date; markCancelled preserves access end', async () => {
    await db.subscriptions.add(mk({ id: 'p', nextChargeDate: '2026-12-04', costCents: 1000, taxCents: 80 }))
    const paid = await markPaid('p', '2026-12-03')
    expect(paid?.nextChargeDate).toBe('2027-01-04')
    const tx = await db.transactions.toArray()
    expect(tx).toHaveLength(1)
    expect(tx[0]).toMatchObject({ type: 'bill_payment', amountCents: 1080, subscriptionId: 'p' })

    const c = await markCancelled('p', { cancelledOn: '2026-12-03' })
    expect(c).toMatchObject({ status: 'cancelled', cancelledOn: '2026-12-03', accessEndDate: '2027-01-03' })
    expect(c?.nextChargeDate).toBeUndefined()
  })

  it('markPaid on a trial converts it to active', async () => {
    await db.subscriptions.add(mk({ id: 't', status: 'trial', trialEndDate: '2026-12-04', autoConverts: true }))
    const r = await markPaid('t', '2026-12-04')
    expect(r?.status).toBe('active')
    expect(r?.nextChargeDate).toBe('2027-01-04')
  })

  it('JSON backup round-trips in replace mode', async () => {
    await seedSample(new Date(2026, 11, 3))
    const before = await buildBackup()
    const json = JSON.parse(JSON.stringify(before))
    await db.subscriptions.clear()
    await db.alerts.clear()
    await restoreBackup(json, 'replace')
    const after = await buildBackup()
    expect(after.data.subscriptions).toHaveLength(before.data.subscriptions.length)
    // "Replace" stamps restored rows with the restore time (so they also win over older deletions elsewhere)
    expect(after.data.payment_methods.map(({ updatedAt: _u, ...rest }) => rest)).toEqual(before.data.payment_methods.map(({ updatedAt: _u, ...rest }) => rest))
    // merge twice is idempotent
    await restoreBackup(json, 'merge')
    expect((await db.subscriptions.count())).toBe(before.data.subscriptions.length)
  })

  it('rejects a foreign JSON file', async () => {
    await expect(restoreBackup({ hello: 'world' }, 'merge')).rejects.toThrow(/not a Ledger backup/)
  })

  it('CSV round-trips subscriptions (relinking accounts and cards) and transactions', async () => {
    await seedSample(new Date(2026, 11, 3))
    const subs = await db.subscriptions.toArray()
    const csv = subscriptionsToCsv(subs, await db.accounts.toArray(), await db.payment_methods.toArray())
    const txCsv = transactionsToCsv(await db.transactions.toArray(), subs)
    await Promise.all([db.accounts.clear(), db.payment_methods.clear(), db.subscriptions.clear(), db.transactions.clear()])
    const r = await importSubscriptionsCsv(csv)
    expect(r.errors).toEqual([])
    expect(r.added).toBe(subs.length)
    expect(await db.accounts.count()).toBe(2)
    expect(await db.payment_methods.count()).toBe(2)
    const verizon = (await db.subscriptions.toArray()).find((s) => s.name === 'Verizon Wireless')!
    expect(verizon.lineItems).toHaveLength(4)
    expect(verizon.autopay).toBe(false)
    expect(verizon.autopayDiscountCents).toBe(1000)
    expect(verizon.notes).toContain('\n')
    const t = await importTransactionsCsv(txCsv)
    expect(t.added).toBe(3)
  })

  it('CSV export neutralises formula injection and import reverses it', async () => {
    await db.subscriptions.add(mk({ id: 'f', name: '=HYPERLINK("http://x")' }))
    const csv = subscriptionsToCsv(await db.subscriptions.toArray(), [], [])
    expect(csv).toContain("'=HYPERLINK")
    await db.subscriptions.clear()
    await importSubscriptionsCsv(csv)
    expect((await db.subscriptions.toArray())[0].name).toBe('=HYPERLINK("http://x")')
  })
})
