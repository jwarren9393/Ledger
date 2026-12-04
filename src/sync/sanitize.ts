import {
  CARD_NETWORKS,
  CATEGORIES,
  PLATFORMS,
  SYNC_TABLES,
  tombstoneId,
  type Account,
  type AlertEntry,
  type PaymentMethod,
  type Subscription,
  type Tombstone,
  type Transaction,
} from '../db/types'
import { emptySnapshot, type Snapshot } from './snapshot'

/**
 * Data that comes from outside this device (the cloud file, an imported backup) is untrusted: a
 * leaked sync token or a hand-edited file must not be able to inject script URLs, absurd numbers or
 * unknown fields. Every row is rebuilt from a whitelist of known fields with validated values;
 * rows that cannot be repaired are dropped (and counted).
 */
export interface SanitizeResult {
  snapshot: Snapshot
  dropped: number
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_CENTS = 1e12

const str = (v: unknown, max = 500): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)
const reqStr = (v: unknown, max = 500): string | null => {
  const s = str(v, max)
  return s && s.trim() ? s : null
}
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const cents = (v: unknown): number | undefined => {
  const n = num(v)
  return n === undefined || Math.abs(n) > MAX_CENTS ? undefined : Math.round(n)
}
const date = (v: unknown): string | undefined => (typeof v === 'string' && DATE_RE.test(v) ? v : undefined)
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined => (allowed.includes(v as T) ? (v as T) : undefined)
const strArr = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 500).map((x) => x.slice(0, 200)) : undefined)

/** Only http(s) links may ever reach an `<a href>`. */
function httpUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 2000) return undefined
  try {
    const u = new URL(v)
    return u.protocol === 'http:' || u.protocol === 'https:' ? v : undefined
  } catch {
    return undefined
  }
}

/** Drop keys whose value is undefined so stored rows (and equality checks) stay clean. */
function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as Array<keyof T>) if (o[k] === undefined) delete o[k]
  return o
}

function times(r: Record<string, unknown>): { createdAt: number; updatedAt: number } {
  const createdAt = num(r.createdAt) ?? 0
  return { createdAt, updatedAt: num(r.updatedAt) ?? createdAt }
}

type Rec = Record<string, unknown>
const asRec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null)

function account(r: Rec): Account | null {
  const id = reqStr(r.id, 200)
  const email = reqStr(r.email, 320)
  if (!id || !email) return null
  return clean({ id, email, label: str(r.label, 200), notes: str(r.notes, 5000), ...times(r) })
}

function paymentMethod(r: Rec): PaymentMethod | null {
  const id = reqStr(r.id, 200)
  const last4 = typeof r.last4 === 'string' && /^\d{4}$/.test(r.last4) ? r.last4 : null // never anything longer than 4 digits
  if (!id || !last4) return null
  const m = num(r.expMonth)
  const y = num(r.expYear)
  return clean({
    id,
    network: oneOf(r.network, CARD_NETWORKS) ?? 'Other',
    last4,
    expMonth: m !== undefined && m >= 1 && m <= 12 ? Math.round(m) : undefined,
    expYear: y !== undefined && y >= 2000 && y <= 2200 ? Math.round(y) : undefined,
    nickname: str(r.nickname, 100),
    ...times(r),
  })
}

function subscription(r: Rec): Subscription | null {
  const id = reqStr(r.id, 200)
  const name = reqStr(r.name, 300)
  const status = oneOf(r.status, ['trial', 'active', 'cancelled'] as const)
  const cadence = oneOf(r.cadence, ['monthly', 'quarterly', 'annual'] as const)
  const costCents = cents(r.costCents)
  if (!id || !name || !status || !cadence || costCents === undefined) return null
  const lineItems = Array.isArray(r.lineItems)
    ? r.lineItems
        .map(asRec)
        .filter((x): x is Rec => x !== null)
        .map((x) => ({ label: str(x.label, 200) ?? '', costCents: cents(x.costCents) ?? 0 }))
        .slice(0, 100)
    : undefined
  const { createdAt, updatedAt } = times(r)
  return clean({
    id,
    name,
    kind: oneOf(r.kind, ['subscription', 'bill'] as const) ?? 'subscription',
    category: oneOf(r.category, CATEGORIES) ?? 'Other',
    status,
    costCents,
    taxCents: cents(r.taxCents) ?? 0,
    cadence,
    nextChargeDate: date(r.nextChargeDate),
    autopay: bool(r.autopay) ?? false,
    autopayDiscountCents: cents(r.autopayDiscountCents),
    trialEndDate: date(r.trialEndDate),
    autoConverts: bool(r.autoConverts),
    cancelledOn: date(r.cancelledOn),
    accessEndDate: date(r.accessEndDate),
    accountId: str(r.accountId, 200),
    paymentMethodId: str(r.paymentMethodId, 200),
    platform: oneOf(r.platform, PLATFORMS) ?? 'Direct merchant',
    manageUrl: httpUrl(r.manageUrl),
    lineItems,
    notes: str(r.notes, 5000),
    createdAt,
    updatedAt,
  })
}

function transaction(r: Rec): Transaction | null {
  const id = reqStr(r.id, 200)
  const type = oneOf(r.type, ['income', 'expense', 'bill_payment'] as const)
  const amountCents = cents(r.amountCents)
  const d = date(r.date)
  if (!id || !type || amountCents === undefined || !d) return null
  return clean({
    id,
    type,
    description: str(r.description, 500) ?? '',
    amountCents,
    date: d,
    category: str(r.category, 200),
    recurring: bool(r.recurring),
    subscriptionId: str(r.subscriptionId, 200),
    paymentMethodId: str(r.paymentMethodId, 200),
    ...times(r),
  })
}

function alert(r: Rec): AlertEntry | null {
  const id = reqStr(r.id, 200)
  const type = oneOf(r.type, ['decline', 'reminder'] as const)
  const d = date(r.date)
  if (!id || !type || !d) return null
  return clean({
    id,
    type,
    date: d,
    paymentMethodId: str(r.paymentMethodId, 200),
    subscriptionIds: strArr(r.subscriptionIds),
    message: str(r.message, 2000),
    resolved: bool(r.resolved),
    reminderKey: str(r.reminderKey, 400),
    reminderKind: oneOf(r.reminderKind, ['trial-end', 'renewal', 'manual-due'] as const),
    subscriptionId: str(r.subscriptionId, 200),
    dueDate: date(r.dueDate),
    ...times(r),
  })
}

function tombstone(r: Rec): Tombstone | null {
  const table = oneOf(r.table, SYNC_TABLES)
  const rowId = reqStr(r.rowId, 200)
  const deletedAt = num(r.deletedAt)
  if (!table || !rowId || deletedAt === undefined) return null
  return { id: tombstoneId(table, rowId), table, rowId, deletedAt }
}

function build<T extends { id: string; updatedAt?: number }>(list: unknown, make: (r: Rec) => T | null, counter: { dropped: number }): T[] {
  if (!Array.isArray(list)) throw new Error('The data is damaged (a table is missing).')
  const byId = new Map<string, T>()
  for (const item of list) {
    const rec = asRec(item)
    const row = rec ? make(rec) : null
    if (!row) {
      counter.dropped++
      continue
    }
    const mine = byId.get(row.id)
    if (!mine || (row.updatedAt ?? 0) > (mine.updatedAt ?? 0)) byId.set(row.id, row)
  }
  return [...byId.values()]
}

/**
 * Validate and normalise the `data` object of a Ledger backup / sync snapshot.
 * Throws when the structure itself is wrong; drops (and counts) individual bad rows.
 * Accepts v1 backups (no `updatedAt`, no `tombstones`).
 */
export function sanitizeSnapshot(data: unknown): SanitizeResult {
  const d = asRec(data)
  if (!d) throw new Error('The data is damaged (not an object).')
  const counter = { dropped: 0 }
  const snapshot = emptySnapshot()
  snapshot.accounts = build(d.accounts, account, counter)
  snapshot.payment_methods = build(d.payment_methods, paymentMethod, counter)
  snapshot.subscriptions = build(d.subscriptions, subscription, counter)
  snapshot.transactions = build(d.transactions, transaction, counter)
  snapshot.alerts = build(d.alerts, alert, counter)
  snapshot.tombstones = d.tombstones === undefined ? [] : build(d.tombstones, tombstone, counter)
  // Two different alert rows must never share a reminderKey (unique index).
  const seen = new Set<string>()
  snapshot.alerts = snapshot.alerts.filter((a) => {
    if (!a.reminderKey) return true
    if (seen.has(a.reminderKey)) {
      counter.dropped++
      return false
    }
    seen.add(a.reminderKey)
    return true
  })
  return { snapshot, dropped: counter.dropped }
}
