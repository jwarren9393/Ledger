import { CATEGORIES, type Category, type PaymentMethod, type Subscription, type Transaction } from '../db/types'
import { monthKey } from './dates'

/** One full billing charge (base + tax). */
export function chargeCents(s: Pick<Subscription, 'costCents' | 'taxCents'>): number {
  return s.costCents + (s.taxCents || 0)
}

const DIVISOR = { monthly: 1, quarterly: 3, annual: 12 } as const

/** Cost normalised to a monthly figure. */
export function monthlyCents(s: Pick<Subscription, 'costCents' | 'taxCents' | 'cadence'>): number {
  return Math.round(chargeCents(s) / DIVISOR[s.cadence])
}

export interface CategoryBurn {
  category: Category
  monthlyCents: number
  items: Subscription[]
}

export interface BurnSummary {
  /** Currently billed recurring costs per month (status = active). */
  billedMonthlyCents: number
  byCategory: CategoryBurn[]
  /** Extra monthly cost if every auto-converting trial is left running. */
  trialConversionMonthlyCents: number
  convertingTrials: Subscription[]
  /** billed + trial conversions */
  projectedMonthlyCents: number
  /** Monthly savings available by enrolling in AutoPay on manual items. */
  autopayDiscountMonthlyCents: number
  manualCount: number
}

export function summarizeBurn(subs: Subscription[]): BurnSummary {
  const active = subs.filter((s) => s.status === 'active')
  const trials = subs.filter((s) => s.status === 'trial' && s.autoConverts)

  const byCategory: CategoryBurn[] = CATEGORIES.map((category) => {
    const items = active.filter((s) => s.category === category)
    return { category, items, monthlyCents: items.reduce((n, s) => n + monthlyCents(s), 0) }
  }).filter((c) => c.items.length > 0)

  const billedMonthlyCents = byCategory.reduce((n, c) => n + c.monthlyCents, 0)
  const trialConversionMonthlyCents = trials.reduce((n, s) => n + monthlyCents(s), 0)
  const manual = active.filter((s) => !s.autopay)

  return {
    billedMonthlyCents,
    byCategory,
    trialConversionMonthlyCents,
    convertingTrials: [...trials].sort((a, b) => (a.trialEndDate ?? '').localeCompare(b.trialEndDate ?? '')),
    projectedMonthlyCents: billedMonthlyCents + trialConversionMonthlyCents,
    autopayDiscountMonthlyCents: manual.reduce((n, s) => n + (s.autopayDiscountCents ?? 0), 0),
    manualCount: manual.length,
  }
}

/** What-If: savings from toggling a set of subscriptions/trials off. */
export function simulateSavings(subs: Subscription[], offIds: Set<string>) {
  const counted = subs.filter(
    (s) => (s.status === 'active' || (s.status === 'trial' && s.autoConverts)) && offIds.has(s.id),
  )
  const monthly = counted.reduce((n, s) => n + monthlyCents(s), 0)
  return { monthlyCents: monthly, annualCents: monthly * 12, count: counted.length }
}

export interface Cashflow {
  month: string
  incomeCents: number
  fixedCents: number
  /** income − fixed recurring commitments */
  discretionaryCents: number
  oneOffCents: number
  /** discretionary − one-off spending */
  netCents: number
  /** share of the discretionary budget already spent (0..∞) */
  spentRatio: number
}

export function monthlyCashflow(txns: Transaction[], subs: Subscription[], month: string): Cashflow {
  const incomeCents = txns
    .filter((t) => t.type === 'income')
    .filter((t) => (t.recurring ? monthKey(t.date) <= month : monthKey(t.date) === month))
    .reduce((n, t) => n + t.amountCents, 0)
  const oneOffCents = txns
    .filter((t) => t.type === 'expense' && monthKey(t.date) === month)
    .reduce((n, t) => n + t.amountCents, 0)
  const fixedCents = subs.filter((s) => s.status === 'active').reduce((n, s) => n + monthlyCents(s), 0)
  const discretionaryCents = incomeCents - fixedCents
  return {
    month,
    incomeCents,
    fixedCents,
    discretionaryCents,
    oneOffCents,
    netCents: discretionaryCents - oneOffCents,
    spentRatio: discretionaryCents > 0 ? oneOffCents / discretionaryCents : oneOffCents > 0 ? Infinity : 0,
  }
}

/** Card expiry state relative to `now`. */
export function cardExpiry(card: PaymentMethod, now: Date = new Date()): 'expired' | 'soon' | 'ok' | 'unknown' {
  if (!card.expMonth || !card.expYear) return 'unknown'
  // Cards are valid through the END of the printed month.
  const end = new Date(card.expYear, card.expMonth, 0, 23, 59, 59)
  if (end.getTime() < now.getTime()) return 'expired'
  const soon = new Date(now.getTime() + 60 * 24 * 3600 * 1000)
  return end.getTime() <= soon.getTime() ? 'soon' : 'ok'
}

export function cardLabel(card: Pick<PaymentMethod, 'network' | 'last4' | 'nickname'> | undefined): string {
  return card ? `${card.network} ••••${card.last4}` : 'No card'
}
