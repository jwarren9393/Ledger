import { db } from '../db/db'
import type { PaymentMethod } from '../db/types'
import { todayISO } from './dates'
import { buildNotification, collectDue, type NotificationSpec } from './reminders'

export const DEFAULT_NOTIFY_HOUR = 9

export async function getNotifyHour(): Promise<number> {
  const s = await db.settings.get('notifyHour')
  return typeof s?.value === 'number' ? s.value : DEFAULT_NOTIFY_HOUR
}

export type ShowFn = (spec: NotificationSpec) => Promise<void>

/**
 * Fire every reminder that is due today (= due date is tomorrow) and hasn't
 * fired yet. Shared by the page and the service worker. The `alerts` row
 * (unique `reminderKey`) is written BEFORE showing so concurrent runs
 * (page + SW) cannot double-notify.
 *
 * Returns the number of notifications shown.
 */
export async function runReminderCheck(show: ShowFn, canNotify: boolean, now: Date = new Date()): Promise<number> {
  if (!canNotify) return 0
  if (now.getHours() < (await getNotifyHour())) return 0 // wait for the configured time on the day-before

  const today = todayISO(now)
  const subs = await db.subscriptions.where('status').anyOf('trial', 'active').toArray()
  const due = collectDue(subs, today)
  if (!due.length) return 0

  const cards = new Map<string, PaymentMethod>((await db.payment_methods.toArray()).map((c) => [c.id, c]))
  let shown = 0
  for (const item of due) {
    try {
      await db.alerts.add({
        // Deterministic id: two synced devices that fire the same reminder produce the SAME row, not a duplicate.
        id: `reminder:${item.key}`,
        type: 'reminder',
        createdAt: now.getTime(),
        updatedAt: now.getTime(),
        date: today,
        reminderKey: item.key,
        reminderKind: item.kind,
        subscriptionId: item.sub.id,
        dueDate: item.dueDate,
        message: `${item.sub.name}: ${item.kind} reminder`,
      })
    } catch {
      continue // unique key hit: already notified for this item+date
    }
    await show(buildNotification(item, item.sub.paymentMethodId ? cards.get(item.sub.paymentMethodId) : undefined))
    shown++
  }
  return shown
}
