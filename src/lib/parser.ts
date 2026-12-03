import type { Cadence, CardNetwork, Category, Platform } from '../db/types'
import { toISO } from './dates'

/** Everything the intake flow tries to pre-fill. All fields optional — the user confirms. */
export interface ParsedReceipt {
  name?: string
  costCents?: number
  taxCents?: number
  cadence?: Cadence
  /** Next renewal / bill-due date. */
  nextChargeDate?: string
  trialEndDate?: string
  isTrial?: boolean
  autoConverts?: boolean
  cardLast4?: string
  cardNetwork?: CardNetwork
  email?: string
  manageUrl?: string
  category?: Category
  platform?: Platform
}

const KNOWN: { re: RegExp; name: string; category?: Category; platform?: Platform }[] = [
  { re: /\bnetflix\b/i, name: 'Netflix' },
  { re: /\bspotify\b/i, name: 'Spotify' },
  { re: /\bhulu\b/i, name: 'Hulu' },
  { re: /\bdisney\s*\+|\bdisney plus\b/i, name: 'Disney+' },
  { re: /\byoutube\s*(premium|music|tv)?/i, name: 'YouTube Premium', platform: 'Google Play / Payments' },
  { re: /\bicloud\b/i, name: 'iCloud+', platform: 'Apple' },
  { re: /\bapple\s*(music|tv\+?|one|arcade)\b/i, name: 'Apple subscription', platform: 'Apple' },
  { re: /\bgoogle one\b/i, name: 'Google One', platform: 'Google Play / Payments' },
  { re: /\badobe\b/i, name: 'Adobe Creative Cloud' },
  { re: /\bmicrosoft 365\b|\boffice 365\b/i, name: 'Microsoft 365' },
  { re: /\bdropbox\b/i, name: 'Dropbox' },
  { re: /\bchat\s?gpt\b|\bopenai\b/i, name: 'ChatGPT' },
  { re: /\bcursor\b/i, name: 'Cursor' },
  { re: /\bgithub\b/i, name: 'GitHub' },
  { re: /\bprime video\b|\bamazon prime\b/i, name: 'Amazon Prime' },
  { re: /\bparamount\s*\+|\bparamount plus\b/i, name: 'Paramount+' },
  { re: /\bpeacock\b/i, name: 'Peacock' },
  { re: /\bhbo\b|\bmax\.com\b/i, name: 'Max' },
  { re: /\bnotion\b/i, name: 'Notion' },
  { re: /\b1password\b/i, name: '1Password' },
  { re: /\bnordvpn\b/i, name: 'NordVPN' },
  { re: /\baudible\b/i, name: 'Audible' },
  { re: /\bduolingo\b/i, name: 'Duolingo' },
  { re: /\bcanva\b/i, name: 'Canva' },
  { re: /\bverizon\b/i, name: 'Verizon', category: 'Mobile / Utilities' },
  { re: /\bt-?mobile\b/i, name: 'T-Mobile', category: 'Mobile / Utilities' },
  { re: /\bat&t\b/i, name: 'AT&T', category: 'Mobile / Utilities' },
  { re: /\bmint mobile\b/i, name: 'Mint Mobile', category: 'Mobile / Utilities' },
  { re: /\bcricket wireless\b/i, name: 'Cricket Wireless', category: 'Mobile / Utilities' },
  { re: /\bpublic storage\b/i, name: 'Public Storage', category: 'Housing / Storage' },
  { re: /\bextra space\b/i, name: 'Extra Space Storage', category: 'Housing / Storage' },
  { re: /\bcubesmart\b/i, name: 'CubeSmart', category: 'Housing / Storage' },
]

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'

interface FoundDate {
  iso: string
  index: number
  end: number
}

function mkDate(y: number, m: number, d: number): string | undefined {
  const dt = new Date(y, m, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m || dt.getDate() !== d) return undefined
  return toISO(dt)
}

/** Year-less dates resolve to the next occurrence on/after (today − 30 days) so recent past stays in the past. */
function inferYear(m: number, d: number, today: Date): number {
  const floor = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)
  let y = today.getFullYear()
  if (new Date(y, m, d) < floor) y += 1
  return y
}

export function findDates(text: string, today: Date = new Date()): FoundDate[] {
  const out: FoundDate[] = []
  const push = (iso: string | undefined, m: RegExpExecArray) => {
    if (iso) out.push({ iso, index: m.index, end: m.index + m[0].length })
  }
  let m: RegExpExecArray | null

  // 2026-12-03
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/g
  while ((m = iso.exec(text))) push(mkDate(+m[1], +m[2] - 1, +m[3]), m)

  // Dec 3, 2026 | December 3 2026 | Dec 3
  const mdy = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, 'gi')
  while ((m = mdy.exec(text))) {
    const mon = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase())
    const day = +m[2]
    push(mkDate(m[3] ? +m[3] : inferYear(mon, day, today), mon, day), m)
  }

  // 3 Dec 2026 | 3rd December
  const dmy = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?(?:,?\\s+(20\\d{2}))?\\b`, 'gi')
  while ((m = dmy.exec(text))) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase())
    const day = +m[1]
    push(mkDate(m[3] ? +m[3] : inferYear(mon, day, today), mon, day), m)
  }

  // 12/03/2026 or 12/03/26 (US month-first)
  const us = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/g
  while ((m = us.exec(text))) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    push(mkDate(y, +m[1] - 1, +m[2]), m)
  }

  // de-dupe overlapping matches (keep the first/longest at a location)
  out.sort((a, b) => a.index - b.index || b.end - a.end)
  return out.filter((d, i) => i === 0 || d.index >= out[i - 1].end)
}

/** Nearest date that starts within `window` chars after a label match. */
function dateAfterLabel(text: string, dates: FoundDate[], label: RegExp, window = 45): string | undefined {
  const re = new RegExp(label.source, label.flags.includes('g') ? label.flags : label.flags + 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const from = m.index + m[0].length
    const hit = dates.find((d) => d.index >= from && d.index - from <= window)
    if (hit) return hit.iso
  }
  return undefined
}

function toCents(raw: string): number {
  return Math.round(parseFloat(raw.replace(/,/g, '')) * 100)
}

const AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?/g

function amountsOnLine(line: string): number[] {
  const out: number[] = []
  const re = new RegExp(AMOUNT.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) out.push(toCents(`${m[1]}.${m[2] ?? '00'}`))
  return out
}

function guessName(text: string): string | undefined {
  for (const k of KNOWN) if (k.re.test(text)) return k.name

  const from = text.match(/(?:receipt|invoice|statement|order|payment|subscription)\s+from\s+([A-Z][\w&.' -]{1,38}?)(?:[\n.,!:]|\s{2}|$)/i)
  if (from) return from[1].trim()
  const welcome = text.match(/welcome to\s+([A-Z][\w&.' -]{1,38}?)(?:[\n.,!:]|$)/i)
  if (welcome) return welcome[1].trim()
  const thanks = text.match(/thank(?:s| you) for (?:subscribing|joining|signing up) (?:to|for|with)\s+([A-Z][\w&.' -]{1,38}?)(?:[\n.,!:]|$)/i)
  if (thanks) return thanks[1].trim()

  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    if (!line || line.length > 40 || /[$@:]|\d{3,}|https?:/i.test(line)) continue
    if (/^(receipt|invoice|order|thank|hi|hello|dear|total|date|subtotal|tax)\b/i.test(line)) continue
    if (/[a-z]/i.test(line)) return line.replace(/\s+/g, ' ')
  }
  return undefined
}

export function parseReceiptText(rawText: string, today: Date = new Date()): ParsedReceipt {
  const text = rawText.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ')
  const lines = text.split(/\r?\n/)
  const res: ParsedReceipt = {}

  // --- service, category, platform -------------------------------------------------------
  res.name = guessName(text)
  const known = KNOWN.find((k) => k.re.test(text))
  if (known?.category) res.category = known.category
  if (known?.platform) res.platform = known.platform
  if (!res.platform) {
    if (/google play|play store/i.test(text)) res.platform = 'Google Play / Payments'
    else if (/app store|itunes|apple\.com|apple id/i.test(text)) res.platform = 'Apple'
    else if (/stripe/i.test(text)) res.platform = 'Stripe'
  }
  if (!res.category) {
    if (/wireless|mobile plan|phone line|data plan|utility|electric|internet/i.test(text)) res.category = 'Mobile / Utilities'
    else if (/storage unit|self[- ]storage|rent\b|lease/i.test(text)) res.category = 'Housing / Storage'
  }

  // --- trial -----------------------------------------------------------------------------
  res.isTrial = /free trial|trial period|trial (?:ends?|expires?|started)|your trial/i.test(text)
  if (res.isTrial) {
    const charges = /(will (?:automatically )?(?:renew|be charged|convert|begin billing)|auto[- ]?renew|then \$|after (?:the |your )?(?:free )?trial)/i.test(text)
    const none = /no (?:payment|charge|card|credit card)|won'?t be charged|will not be charged|cancel anytime, no/i.test(text)
    res.autoConverts = charges && !none
  }

  // --- amounts ---------------------------------------------------------------------------
  let tax: number | undefined
  let subtotal: number | undefined
  let total: number | undefined
  let firstOther: number | undefined
  for (const line of lines) {
    const amts = amountsOnLine(line)
    if (!amts.length) continue
    const a = amts[amts.length - 1]
    if (/\b(?:sales\s+)?tax\b|\bvat\b|\bgst\b/i.test(line) && !/subtotal|before tax|plus tax|excl/i.test(line)) tax ??= a
    else if (/subtotal|sub-total|plan price|price\b|amount before tax/i.test(line)) subtotal ??= amts[0]
    else if (/\btotal\b|amount (?:due|charged|paid)|you paid|you were charged|charged|billed|payment of/i.test(line)) total ??= a
    else firstOther ??= amts[0]
  }
  // Post-trial price takes priority on trial emails ("then $9.99/month").
  const trialPrice = text.match(
    /(?:then|after(?:\s+(?:the|your))?\s+(?:free\s+)?trial|starting(?:\s+\w+\s+\d+)?|will be charged|renews?\s+(?:at|for))[^$\n]{0,40}\$\s?([\d,]+(?:\.\d{2})?)/i,
  )
  if (res.isTrial && trialPrice) {
    res.costCents = toCents(trialPrice[1])
  } else if (subtotal !== undefined) {
    res.costCents = subtotal
    if (tax !== undefined) res.taxCents = tax
  } else if (total !== undefined) {
    if (tax !== undefined && total > tax) {
      res.costCents = total - tax
      res.taxCents = tax
    } else res.costCents = total
  } else if (firstOther !== undefined) {
    res.costCents = firstOther
  }

  // --- cadence: whichever keyword appears first -------------------------------------------
  const cad: [Cadence, RegExp][] = [
    ['annual', /\b(?:annual(?:ly)?|yearly|per year|\/\s?(?:yr|year)|a year|every year|12[- ]month)\b/i],
    ['quarterly', /\b(?:quarterly|per quarter|every 3 months|3[- ]month)\b/i],
    ['monthly', /\b(?:monthly|per month|\/\s?(?:mo|month)|a month|every month|each month)\b/i],
  ]
  const hits = cad
    .map(([c, re]) => ({ c, i: text.search(re) }))
    .filter((h) => h.i >= 0)
    .sort((a, b) => a.i - b.i)
  if (hits.length) res.cadence = hits[0].c

  // --- dates -----------------------------------------------------------------------------
  const dates = findDates(text, today)
  const trialEnd = dateAfterLabel(
    text,
    dates,
    /(?:trial\s+(?:ends?|expires?|period ends?)|free until|free through|cancel (?:before|by|on or before)|ends? on|expires? on)/i,
  )
  const renewal = dateAfterLabel(
    text,
    dates,
    /(?:next (?:billing|charge|payment|invoice)(?: date)?|renews?(?: on)?|renewal date|due (?:on|date)|billed on|will be charged on|payment due|auto[- ]?renews? on)/i,
  )
  if (res.isTrial) {
    res.trialEndDate = trialEnd ?? renewal
    if (res.trialEndDate) res.nextChargeDate = res.trialEndDate
  } else {
    res.nextChargeDate = renewal ?? trialEnd
  }

  // --- card ------------------------------------------------------------------------------
  const last4 =
    text.match(/(?:ending(?: in)?|last\s*4(?: digits)?(?: of)?|card(?: number)?(?: ending(?: in)?)?)\s*[:#-]?\s*[•*xX.\s·-]*(\d{4})\b/i) ??
    text.match(/[•*xX·]{2,}\s*(\d{4})\b/) ??
    text.match(/\b(?:visa|mastercard|master card|amex|american express|discover)\b[^\n\d]{0,25}(\d{4})\b/i)
  if (last4) res.cardLast4 = last4[1]
  const net = text.match(/\b(visa|master\s?card|amex|american express|discover|debit)\b/i)
  if (net) {
    const n = net[1].toLowerCase().replace(/\s/g, '')
    res.cardNetwork = n === 'visa' ? 'Visa' : n === 'mastercard' ? 'Mastercard' : n === 'discover' ? 'Discover' : n === 'debit' ? 'Debit' : 'Amex'
  }

  // --- email (prefer the account holder over the sender) ---------------------------------
  const emails = [...text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => ({ e: m[0], i: m.index ?? 0 }))
  const sender = /^(?:no-?reply|do-?not-?reply|support|billing|receipts?|help|info|hello|team|service|orders?|payments?|invoice)/i
  const personal = emails.filter((x) => !sender.test(x.e))
  const labelled = personal.find((x) => /(?:sent to|to:|account|login|email|signed in as|for)\s*:?\s*$/i.test(text.slice(Math.max(0, x.i - 25), x.i)))
  res.email = (labelled ?? personal[0])?.e.toLowerCase()

  // --- manage / cancel URL ---------------------------------------------------------------
  const urls = [...text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)].map((m) => m[0].replace(/[.,;:!]+$/, ''))
  res.manageUrl =
    urls.find((u) => /cancel|manage|subscription|billing|membership|account/i.test(u)) ??
    undefined

  // drop undefined keys for tidy output
  return Object.fromEntries(Object.entries(res).filter(([, v]) => v !== undefined)) as ParsedReceipt
}
