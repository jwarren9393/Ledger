import Papa from 'papaparse'
import { db } from '../db/db'
import {
  CARD_NETWORKS,
  CATEGORIES,
  PLATFORMS,
  type Account,
  type Cadence,
  type CardNetwork,
  type Category,
  type LineItem,
  type PaymentMethod,
  type Platform,
  type SubKind,
  type SubStatus,
  type Subscription,
  type Transaction,
  type TransactionType,
} from '../db/types'
import { uid } from './actions'
import { isValidISO } from './dates'
import { parseMoney } from './money'

/** Neutralise spreadsheet formula injection on text cells (undone on import). */
const safe = (v: string | undefined): string => {
  const s = v ?? ''
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}
const unsafe = (v: string | undefined): string => {
  const s = (v ?? '').trim()
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s
}
const money = (c: number | undefined) => (c === undefined ? '' : (c / 100).toFixed(2))
const bool = (v: unknown) => /^(true|yes|y|1)$/i.test(String(v ?? '').trim())

export const SUBSCRIPTION_COLUMNS = [
  'name', 'kind', 'category', 'status', 'cost', 'tax', 'cadence', 'nextChargeDate', 'autopay', 'autopayDiscount',
  'trialEndDate', 'autoConverts', 'cancelledOn', 'accessEndDate', 'accountEmail', 'platform', 'cardNetwork',
  'cardLast4', 'cardExp', 'manageUrl', 'lineItems', 'notes',
] as const

export function subscriptionsToCsv(subs: Subscription[], accounts: Account[], cards: PaymentMethod[]): string {
  const acc = new Map(accounts.map((a) => [a.id, a]))
  const card = new Map(cards.map((c) => [c.id, c]))
  const rows = subs.map((s) => {
    const c = s.paymentMethodId ? card.get(s.paymentMethodId) : undefined
    return {
      name: safe(s.name),
      kind: s.kind,
      category: s.category,
      status: s.status,
      cost: money(s.costCents),
      tax: money(s.taxCents),
      cadence: s.cadence,
      nextChargeDate: s.nextChargeDate ?? '',
      autopay: s.autopay ? 'true' : 'false',
      autopayDiscount: money(s.autopayDiscountCents),
      trialEndDate: s.trialEndDate ?? '',
      autoConverts: s.autoConverts === undefined ? '' : String(s.autoConverts),
      cancelledOn: s.cancelledOn ?? '',
      accessEndDate: s.accessEndDate ?? '',
      accountEmail: s.accountId ? acc.get(s.accountId)?.email ?? '' : '',
      platform: s.platform,
      cardNetwork: c?.network ?? '',
      cardLast4: c?.last4 ?? '',
      cardExp: c?.expMonth && c.expYear ? `${String(c.expMonth).padStart(2, '0')}/${c.expYear}` : '',
      manageUrl: s.manageUrl ?? '',
      lineItems: (s.lineItems ?? []).map((l) => `${l.label.replace(/[|:]/g, ' ')}:${money(l.costCents)}`).join('|'),
      notes: safe(s.notes),
    }
  })
  return Papa.unparse({ fields: [...SUBSCRIPTION_COLUMNS], data: rows })
}

export const TRANSACTION_COLUMNS = ['date', 'type', 'description', 'amount', 'category', 'recurring', 'subscription'] as const

export function transactionsToCsv(txns: Transaction[], subs: Subscription[]): string {
  const name = new Map(subs.map((s) => [s.id, s.name]))
  const rows = [...txns]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => ({
      date: t.date,
      type: t.type,
      description: safe(t.description),
      amount: money(t.amountCents),
      category: safe(t.category),
      recurring: t.recurring ? 'true' : 'false',
      subscription: t.subscriptionId ? safe(name.get(t.subscriptionId)) : '',
    }))
  return Papa.unparse({ fields: [...TRANSACTION_COLUMNS], data: rows })
}

export interface CsvImportResult {
  added: number
  skipped: number
  errors: string[]
}

function pick<T extends string>(v: string | undefined, allowed: readonly T[], fallback: T): T {
  const hit = allowed.find((a) => a.toLowerCase() === (v ?? '').trim().toLowerCase())
  return hit ?? fallback
}

function parseRows(text: string): Record<string, string>[] {
  const out = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  })
  return out.data
}

function parseExp(v: string | undefined): { expMonth?: number; expYear?: number } {
  const m = (v ?? '').match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/)
  if (!m) return {}
  const year = m[2].length === 2 ? 2000 + +m[2] : +m[2]
  const month = +m[1]
  return month >= 1 && month <= 12 ? { expMonth: month, expYear: year } : {}
}

/** Import subscriptions CSV (same shape as export). Re-links or creates accounts and cards. */
export async function importSubscriptionsCsv(text: string): Promise<CsvImportResult> {
  const rows = parseRows(text)
  const res: CsvImportResult = { added: 0, skipped: 0, errors: [] }

  await db.transaction('rw', db.subscriptions, db.accounts, db.payment_methods, async () => {
    const accounts = await db.accounts.toArray()
    const cards = await db.payment_methods.toArray()

    for (const [i, r] of rows.entries()) {
      const name = unsafe(r.name)
      if (!name) {
        res.skipped++
        res.errors.push(`Row ${i + 2}: missing name`)
        continue
      }
      const cost = parseMoney(r.cost)
      if (cost === undefined) {
        res.skipped++
        res.errors.push(`Row ${i + 2} (${name}): invalid cost`)
        continue
      }

      let accountId: string | undefined
      const email = (r.accountEmail ?? '').trim().toLowerCase()
      if (email) {
        let a = accounts.find((x) => x.email.toLowerCase() === email)
        if (!a) {
          a = { id: uid(), email, createdAt: Date.now(), updatedAt: Date.now() }
          accounts.push(a)
          await db.accounts.add(a)
        }
        accountId = a.id
      }

      let paymentMethodId: string | undefined
      const last4 = (r.cardLast4 ?? '').replace(/\D/g, '').slice(-4)
      if (last4.length === 4) {
        const network = pick<CardNetwork>(r.cardNetwork, CARD_NETWORKS, 'Other')
        let c = cards.find((x) => x.last4 === last4 && x.network === network)
        if (!c) {
          c = { id: uid(), network, last4, ...parseExp(r.cardExp), createdAt: Date.now(), updatedAt: Date.now() }
          cards.push(c)
          await db.payment_methods.add(c)
        }
        paymentMethodId = c.id
      }

      const lineItems: LineItem[] = (r.lineItems ?? '')
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          const idx = p.lastIndexOf(':')
          return { label: p.slice(0, idx), costCents: parseMoney(p.slice(idx + 1)) ?? 0 }
        })

      const iso = (v: string | undefined) => (isValidISO(v?.trim()) ? v!.trim() : undefined)
      const now = Date.now()
      const sub: Subscription = {
        id: uid(),
        name,
        kind: pick<SubKind>(r.kind, ['subscription', 'bill'], 'subscription'),
        category: pick<Category>(r.category, CATEGORIES, 'Other'),
        status: pick<SubStatus>(r.status, ['trial', 'active', 'cancelled'], 'active'),
        costCents: cost,
        taxCents: parseMoney(r.tax) ?? 0,
        cadence: pick<Cadence>(r.cadence, ['monthly', 'quarterly', 'annual'], 'monthly'),
        nextChargeDate: iso(r.nextChargeDate),
        autopay: bool(r.autopay),
        autopayDiscountCents: parseMoney(r.autopayDiscount),
        trialEndDate: iso(r.trialEndDate),
        autoConverts: r.autoConverts?.trim() ? bool(r.autoConverts) : undefined,
        cancelledOn: iso(r.cancelledOn),
        accessEndDate: iso(r.accessEndDate),
        accountId,
        paymentMethodId,
        platform: pick<Platform>(r.platform, PLATFORMS, 'Direct merchant'),
        manageUrl: r.manageUrl?.trim() || undefined,
        lineItems: lineItems.length ? lineItems : undefined,
        notes: unsafe(r.notes) || undefined,
        createdAt: now,
        updatedAt: now,
      }
      await db.subscriptions.add(sub)
      res.added++
    }
  })
  return res
}

export async function importTransactionsCsv(text: string): Promise<CsvImportResult> {
  const rows = parseRows(text)
  const res: CsvImportResult = { added: 0, skipped: 0, errors: [] }
  const subs = await db.subscriptions.toArray()
  const batch: Transaction[] = []
  for (const [i, r] of rows.entries()) {
    const amount = parseMoney(r.amount)
    const date = r.date?.trim()
    if (amount === undefined || !isValidISO(date)) {
      res.skipped++
      res.errors.push(`Row ${i + 2}: needs a valid date (YYYY-MM-DD) and amount`)
      continue
    }
    const subName = unsafe(r.subscription).toLowerCase()
    batch.push({
      id: uid(),
      type: pick<TransactionType>(r.type, ['income', 'expense', 'bill_payment'], 'expense'),
      description: unsafe(r.description) || 'Imported',
      amountCents: Math.abs(amount),
      date,
      category: unsafe(r.category) || undefined,
      recurring: bool(r.recurring) || undefined,
      subscriptionId: subName ? subs.find((s) => s.name.toLowerCase() === subName)?.id : undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  }
  await db.transactions.bulkAdd(batch)
  res.added = batch.length
  return res
}
