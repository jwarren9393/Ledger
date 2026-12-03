import { addDays, addMonths, differenceInCalendarDays, format, isValid, parseISO } from 'date-fns'
import type { Cadence, ISODate } from '../db/types'

const FMT = 'yyyy-MM-dd'

export function toISO(d: Date): ISODate {
  return format(d, FMT)
}

/** Today as a local calendar date. `now` is injectable for tests. */
export function todayISO(now: Date = new Date()): ISODate {
  return toISO(now)
}

export function parseDate(iso: ISODate): Date {
  return parseISO(iso)
}

export function isValidISO(s: string | undefined): s is ISODate {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && isValid(parseISO(s))
}

export function addDaysISO(iso: ISODate, days: number): ISODate {
  return toISO(addDays(parseISO(iso), days))
}

/** Whole calendar days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: ISODate, to: ISODate): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from))
}

export function advanceByCadence(iso: ISODate, cadence: Cadence): ISODate {
  const d = parseISO(iso)
  const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12
  return toISO(addMonths(d, months))
}

/** "Dec 3" (adds the year when it isn't the current year). */
export function fmtDate(iso: ISODate | undefined, now: Date = new Date()): string {
  if (!isValidISO(iso)) return '—'
  const d = parseISO(iso)
  return format(d, d.getFullYear() === now.getFullYear() ? 'MMM d' : 'MMM d, yyyy')
}

export function fmtLongDate(iso: ISODate | undefined): string {
  if (!isValidISO(iso)) return '—'
  return format(parseISO(iso), 'EEE, MMM d, yyyy')
}

/** Human relative label: "today", "tomorrow", "in 5 days", "3 days ago". */
export function relativeDays(iso: ISODate | undefined, today: ISODate = todayISO()): string {
  if (!isValidISO(iso)) return ''
  const n = daysBetween(today, iso)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n === -1) return 'yesterday'
  return n > 0 ? `in ${n} days` : `${-n} days ago`
}

export function monthKey(iso: ISODate): string {
  return iso.slice(0, 7)
}

export function currentMonthKey(now: Date = new Date()): string {
  return format(now, 'yyyy-MM')
}

export function monthLabel(key: string): string {
  return format(parseISO(`${key}-01`), 'MMMM yyyy')
}

export function shiftMonth(key: string, delta: number): string {
  return format(addMonths(parseISO(`${key}-01`), delta), 'yyyy-MM')
}
