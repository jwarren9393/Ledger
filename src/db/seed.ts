import { db } from './db'
import type { Account, AlertEntry, PaymentMethod, Subscription, Transaction } from './types'
import { addDaysISO, todayISO } from '../lib/dates'
import { uid } from '../lib/actions'

/** Demo data so every view has something to show. Dates are relative to today. */
export async function seedSample(now: Date = new Date()): Promise<void> {
  const today = todayISO(now)
  const d = (n: number) => addDaysISO(today, n)
  const t = Date.now()

  const personal: Account = { id: uid(), email: 'jakwan@example.com', label: 'Personal', createdAt: t, updatedAt: t }
  const work: Account = { id: uid(), email: 'jakwan.work@example.com', label: 'Work / dev', createdAt: t, updatedAt: t }
  const visa: PaymentMethod = { id: uid(), network: 'Visa', last4: '0741', expMonth: 9, expYear: now.getFullYear() + 2, createdAt: t, updatedAt: t }
  const mc: PaymentMethod = { id: uid(), network: 'Mastercard', last4: '4508', expMonth: now.getMonth() + 2 > 12 ? 1 : now.getMonth() + 2, expYear: now.getFullYear() + (now.getMonth() + 2 > 12 ? 1 : 0), createdAt: t, updatedAt: t }

  const base = { taxCents: 0, createdAt: t, updatedAt: t }
  const subs: Subscription[] = [
    // --- trials
    { ...base, id: uid(), name: 'Paramount+', kind: 'subscription', category: 'Digital Subscriptions', status: 'trial', costCents: 799, cadence: 'monthly', trialEndDate: d(1), nextChargeDate: d(1), autoConverts: true, autopay: true, accountId: personal.id, paymentMethodId: visa.id, platform: 'Direct merchant', manageUrl: 'https://www.paramountplus.com/account/' },
    { ...base, id: uid(), name: 'Notion AI', kind: 'subscription', category: 'Digital Subscriptions', status: 'trial', costCents: 1000, taxCents: 80, cadence: 'monthly', trialEndDate: d(6), nextChargeDate: d(6), autoConverts: true, autopay: true, accountId: work.id, paymentMethodId: mc.id, platform: 'Stripe', manageUrl: 'https://www.notion.so/my-account' },
    { ...base, id: uid(), name: 'Audible (promo)', kind: 'subscription', category: 'Digital Subscriptions', status: 'trial', costCents: 1495, cadence: 'monthly', trialEndDate: d(12), autoConverts: false, autopay: false, accountId: personal.id, platform: 'Direct merchant', manageUrl: 'https://www.audible.com/account/overview', notes: 'Free promo — ends cleanly, no card required.' },

    // --- active
    { ...base, id: uid(), name: 'Netflix', kind: 'subscription', category: 'Digital Subscriptions', status: 'active', costCents: 1549, taxCents: 124, cadence: 'monthly', nextChargeDate: d(9), autopay: true, accountId: personal.id, paymentMethodId: visa.id, platform: 'Direct merchant', manageUrl: 'https://www.netflix.com/cancelplan' },
    { ...base, id: uid(), name: 'Spotify Premium', kind: 'subscription', category: 'Digital Subscriptions', status: 'active', costCents: 1199, cadence: 'monthly', nextChargeDate: d(17), autopay: true, accountId: personal.id, paymentMethodId: visa.id, platform: 'Direct merchant', manageUrl: 'https://www.spotify.com/account/subscription/' },
    { ...base, id: uid(), name: 'iCloud+ 2 TB', kind: 'subscription', category: 'Digital Subscriptions', status: 'active', costCents: 999, taxCents: 80, cadence: 'monthly', nextChargeDate: d(21), autopay: true, accountId: personal.id, paymentMethodId: visa.id, platform: 'Apple' },
    { ...base, id: uid(), name: 'Google One', kind: 'subscription', category: 'Digital Subscriptions', status: 'active', costCents: 29999, cadence: 'annual', nextChargeDate: d(120), autopay: true, accountId: work.id, paymentMethodId: mc.id, platform: 'Google Play / Payments' },
    { ...base, id: uid(), name: 'Cursor Pro', kind: 'subscription', category: 'Digital Subscriptions', status: 'active', costCents: 2000, cadence: 'monthly', nextChargeDate: d(14), autopay: true, accountId: work.id, paymentMethodId: mc.id, platform: 'Stripe', manageUrl: 'https://cursor.com/dashboard' },
    {
      ...base, id: uid(), name: 'Verizon Wireless', kind: 'bill', category: 'Mobile / Utilities', status: 'active', costCents: 14500, taxCents: 1190, cadence: 'monthly', nextChargeDate: d(1), autopay: false, autopayDiscountCents: 1000,
      accountId: personal.id, platform: 'Direct merchant', manageUrl: 'https://www.verizon.com/signin',
      lineItems: [{ label: 'iPhone line', costCents: 6500 }, { label: 'Apple Watch line', costCents: 2000 }, { label: 'iPad line', costCents: 2000 }, { label: 'Plan fees & perks', costCents: 4000 }],
      notes: 'Pay manually from the Verizon app.\nEnroll in AutoPay with a debit card for $10/mo discount.',
    },
    { ...base, id: uid(), name: 'Public Storage — Unit 214', kind: 'bill', category: 'Housing / Storage', status: 'active', costCents: 12900, taxCents: 0, cadence: 'monthly', nextChargeDate: d(4), autopay: false, autopayDiscountCents: 500, accountId: personal.id, platform: 'Direct merchant', manageUrl: 'https://www.publicstorage.com/my-account', notes: 'Not on AutoPay — pay by the 5th to avoid late fee.' },
    { ...base, id: uid(), name: 'Renters Insurance', kind: 'bill', category: 'Insurance', status: 'active', costCents: 21000, cadence: 'annual', nextChargeDate: d(75), autopay: true, accountId: personal.id, paymentMethodId: visa.id, platform: 'Direct merchant' },

    // --- cancelled (access preserved)
    { ...base, id: uid(), name: 'Hulu', kind: 'subscription', category: 'Digital Subscriptions', status: 'cancelled', costCents: 1899, cadence: 'monthly', cancelledOn: today, accessEndDate: d(30), autopay: true, accountId: personal.id, paymentMethodId: mc.id, platform: 'Direct merchant' },
    { ...base, id: uid(), name: 'Peacock', kind: 'subscription', category: 'Digital Subscriptions', status: 'cancelled', costCents: 1399, cadence: 'monthly', cancelledOn: d(-70), accessEndDate: d(-45), autopay: true, accountId: personal.id, paymentMethodId: visa.id, platform: 'Apple' },
  ]

  const tx: Transaction[] = [
    { id: uid(), type: 'income', description: 'Paycheck', amountCents: 520000, date: addDaysISO(today, -(now.getDate() - 1)), category: 'Salary', recurring: true, createdAt: t, updatedAt: t },
    { id: uid(), type: 'expense', description: 'Groceries', amountCents: 18640, date: d(-3), category: 'Food', createdAt: t, updatedAt: t },
    { id: uid(), type: 'expense', description: 'Gas', amountCents: 5210, date: d(-1), category: 'Transport', createdAt: t, updatedAt: t },
  ]

  const decline: AlertEntry = {
    id: uid(), type: 'decline', createdAt: t, updatedAt: t, date: d(-2), paymentMethodId: mc.id,
    subscriptionIds: subs.filter((s) => s.paymentMethodId === mc.id && s.status !== 'cancelled').map((s) => s.id),
    message: 'Card declined at Google Play — bank flagged as suspicious.', resolved: false,
  }

  await db.transaction('rw', [db.accounts, db.payment_methods, db.subscriptions, db.transactions, db.alerts], async () => {
    await db.accounts.bulkAdd([personal, work])
    await db.payment_methods.bulkAdd([visa, mc])
    await db.subscriptions.bulkAdd(subs)
    await db.transactions.bulkAdd(tx)
    await db.alerts.add(decline)
  })
}
