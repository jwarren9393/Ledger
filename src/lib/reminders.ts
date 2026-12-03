import type { ISODate, PaymentMethod, ReminderKind, Subscription } from '../db/types'
import { addDaysISO, fmtDate, todayISO } from './dates'
import { cardLabel, chargeCents } from './finance'
import { fmtMoney } from './money'

export interface DueItem {
  sub: Subscription
  kind: ReminderKind
  dueDate: ISODate
  /** Unique per subscription + due date + kind; used as the de-dup key. */
  key: string
}

/** The date a subscription is "due" for reminder purposes, if any. */
export function dueInfo(s: Subscription): { kind: ReminderKind; dueDate: ISODate } | undefined {
  if (s.status === 'trial' && s.trialEndDate) return { kind: 'trial-end', dueDate: s.trialEndDate }
  if (s.status === 'active' && s.nextChargeDate)
    return { kind: s.autopay ? 'renewal' : 'manual-due', dueDate: s.nextChargeDate }
  return undefined
}

function toItem(s: Subscription): DueItem | undefined {
  const info = dueInfo(s)
  return info ? { sub: s, ...info, key: `${s.id}:${info.dueDate}:${info.kind}` } : undefined
}

/**
 * Items that must be notified TODAY: those whose due date is exactly tomorrow.
 * Strict by construction — never earlier, never later.
 */
export function collectDue(subs: Subscription[], today: ISODate = todayISO()): DueItem[] {
  const tomorrow = addDaysISO(today, 1)
  return subs
    .map(toItem)
    .filter((i): i is DueItem => !!i && i.dueDate === tomorrow)
    .sort((a, b) => a.sub.name.localeCompare(b.sub.name))
}

/** For the in-app banner: due today or tomorrow. */
export function collectBanner(subs: Subscription[], today: ISODate = todayISO()) {
  const tomorrow = addDaysISO(today, 1)
  const items = subs.map(toItem).filter((i): i is DueItem => !!i)
  return {
    today: items.filter((i) => i.dueDate === today),
    tomorrow: items.filter((i) => i.dueDate === tomorrow),
  }
}

export interface NotificationSpec {
  title: string
  body: string
  tag: string
  data: { subId: string; kind: ReminderKind; dueDate: ISODate; manageUrl?: string; key: string }
  actions: { action: string; title: string }[]
}

export function buildNotification(item: DueItem, card?: PaymentMethod): NotificationSpec {
  const { sub, kind, dueDate } = item
  const amount = fmtMoney(chargeCents(sub))
  const via = card ? ` on ${cardLabel(card)}` : ''
  let title: string
  let body: string
  let actions: NotificationSpec['actions']

  if (kind === 'trial-end') {
    title = `Trial ends tomorrow: ${sub.name}`
    body = sub.autoConverts
      ? `Cancel before ${fmtDate(dueDate)} or you'll be charged ${amount}${via}.`
      : `Promo ends ${fmtDate(dueDate)} with no charge. Cancel only if you don't want it.`
    actions = [
      { action: 'cancelled', title: 'Mark Cancelled' },
      ...(sub.manageUrl ? [{ action: 'open-manage', title: 'Cancel page' }] : []),
    ]
  } else if (kind === 'manual-due') {
    title = `Bill due tomorrow: ${sub.name}`
    body = `${amount} due ${fmtDate(dueDate)} — not on AutoPay, pay manually${via}.`
    actions = [
      { action: 'paid', title: 'Mark Paid' },
      { action: 'cancelled', title: 'Mark Cancelled' },
    ]
  } else {
    title = `Renews tomorrow: ${sub.name}`
    body = `${amount} will be charged ${fmtDate(dueDate)}${via}.`
    actions = [
      { action: 'paid', title: 'Mark Paid' },
      { action: 'cancelled', title: 'Mark Cancelled' },
    ]
  }

  return {
    title,
    body,
    tag: item.key,
    data: { subId: sub.id, kind, dueDate, manageUrl: sub.manageUrl, key: item.key },
    actions,
  }
}
