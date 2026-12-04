import { db } from '../db/db'
import type { ISODate, Subscription } from '../db/types'
import { addDaysISO, advanceByCadence, todayISO } from './dates'
import { chargeCents } from './finance'

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/**
 * Mark a bill/renewal as paid: logs a bill_payment transaction and rolls
 * `nextChargeDate` forward one cycle. A trial that "converted" becomes an active sub.
 * Safe to call from the service worker.
 */
export async function markPaid(subId: string, today: ISODate = todayISO()): Promise<Subscription | undefined> {
  const sub = await db.subscriptions.get(subId)
  if (!sub || sub.status === 'cancelled') return undefined

  const base = sub.status === 'trial' ? sub.trialEndDate : sub.nextChargeDate
  const next = advanceByCadence(base ?? today, sub.cadence)

  await db.transaction('rw', db.subscriptions, db.transactions, async () => {
    await db.transactions.add({
      id: uid(),
      type: 'bill_payment',
      description: `${sub.name} payment`,
      amountCents: chargeCents(sub),
      date: today,
      category: sub.category,
      subscriptionId: sub.id,
      paymentMethodId: sub.paymentMethodId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    await db.subscriptions.update(sub.id, {
      status: 'active',
      nextChargeDate: next,
      trialEndDate: undefined,
      autoConverts: undefined,
      updatedAt: Date.now(),
    })
  })
  return db.subscriptions.get(subId)
}

/** Default access-end date when cancelling: end of the already-paid period. */
export function defaultAccessEnd(sub: Subscription, today: ISODate = todayISO()): ISODate {
  if (sub.status === 'trial' && sub.trialEndDate) return sub.trialEndDate
  if (sub.nextChargeDate) {
    const end = addDaysISO(sub.nextChargeDate, -1)
    return end < today ? today : end
  }
  return today
}

/** Cancel a subscription while preserving its access-end date and former cost. */
export async function markCancelled(
  subId: string,
  opts: { accessEndDate?: ISODate; cancelledOn?: ISODate } = {},
): Promise<Subscription | undefined> {
  const sub = await db.subscriptions.get(subId)
  if (!sub || sub.status === 'cancelled') return sub
  const cancelledOn = opts.cancelledOn ?? todayISO()
  await db.subscriptions.update(sub.id, {
    status: 'cancelled',
    cancelledOn,
    accessEndDate: opts.accessEndDate ?? defaultAccessEnd(sub, cancelledOn),
    nextChargeDate: undefined,
    updatedAt: Date.now(),
  })
  return db.subscriptions.get(subId)
}

/** Undo a cancellation (e.g. resubscribed). */
export async function reactivate(subId: string, nextChargeDate: ISODate): Promise<void> {
  await db.subscriptions.update(subId, {
    status: 'active',
    nextChargeDate,
    cancelledOn: undefined,
    accessEndDate: undefined,
    updatedAt: Date.now(),
  })
}
