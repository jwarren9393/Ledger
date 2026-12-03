const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function fmtMoney(cents: number): string {
  return usd.format(cents / 100)
}

/** Whole-dollar display for big dashboard numbers. */
export function fmtMoneyShort(cents: number): string {
  const v = cents / 100
  return Math.abs(v) >= 1000
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v)
    : usd.format(v)
}

/** Parse a user-typed amount ("$1,234.5", "9.99") into integer cents. Returns undefined if invalid. */
export function parseMoney(input: string | number | undefined | null): number | undefined {
  if (input === undefined || input === null || input === '') return undefined
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : undefined
  const cleaned = input.replace(/[^0-9.\-]/g, '')
  if (!cleaned || cleaned === '-' || cleaned === '.') return undefined
  const n = Number(cleaned)
  return Number.isFinite(n) ? Math.round(n * 100) : undefined
}

/** Cents → plain string for inputs ("9.99"). */
export function centsToInput(cents: number | undefined): string {
  return cents === undefined ? '' : (cents / 100).toFixed(2)
}
