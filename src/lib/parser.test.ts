import { describe, expect, it } from 'vitest'
import { parseReceiptText } from './parser'

const TODAY = new Date(2026, 11, 3) // Dec 3, 2026

describe('parseReceiptText', () => {
  it('parses a standard monthly receipt email', () => {
    const r = parseReceiptText(
      `Your receipt from Netflix
Sent to jak@example.com
Plan: Standard
Price $15.49 per month
Sales tax $1.24
Total $16.73
Charged to Visa ending in 0741
Next billing date: January 2, 2027
Manage your plan: https://www.netflix.com/youraccount
Contact support@netflix.com`,
      TODAY,
    )
    expect(r.name).toBe('Netflix')
    expect(r.costCents).toBe(1549)
    expect(r.taxCents).toBe(124)
    expect(r.cadence).toBe('monthly')
    expect(r.cardLast4).toBe('0741')
    expect(r.cardNetwork).toBe('Visa')
    expect(r.nextChargeDate).toBe('2027-01-02')
    expect(r.email).toBe('jak@example.com')
    expect(r.manageUrl).toBe('https://www.netflix.com/youraccount')
    expect(r.isTrial).toBe(false)
  })

  it('derives base cost from total minus tax when no subtotal exists', () => {
    const r = parseReceiptText('Acme Cloud\nTax: $0.80\nTotal: $10.79\nBilled monthly', TODAY)
    expect(r.costCents).toBe(999)
    expect(r.taxCents).toBe(80)
  })

  it('detects an auto-converting trial with post-trial price and end date', () => {
    const r = parseReceiptText(
      `Welcome to Paramount+
Your free trial has started. Your trial ends on Dec 4, 2026.
After the free trial, you will be charged $7.99/month and your subscription will automatically renew.
Mastercard •••• 4508
Cancel anytime: https://www.paramountplus.com/account/cancel`,
      TODAY,
    )
    expect(r.isTrial).toBe(true)
    expect(r.autoConverts).toBe(true)
    expect(r.trialEndDate).toBe('2026-12-04')
    expect(r.nextChargeDate).toBe('2026-12-04')
    expect(r.costCents).toBe(799)
    expect(r.cadence).toBe('monthly')
    expect(r.cardLast4).toBe('4508')
    expect(r.cardNetwork).toBe('Mastercard')
    expect(r.manageUrl).toContain('/account/cancel')
  })

  it('treats a no-payment promo as not auto-converting', () => {
    const r = parseReceiptText('Audible\nFree trial promo. No payment method required, you will not be charged. Trial ends 12/15/2026', TODAY)
    expect(r.isTrial).toBe(true)
    expect(r.autoConverts).toBe(false)
    expect(r.trialEndDate).toBe('2026-12-15')
  })

  it('detects annual cadence and rolls year-less dates forward', () => {
    const r = parseReceiptText('Google One\n$299.99 per year\nRenews on Mar 4', TODAY)
    expect(r.cadence).toBe('annual')
    expect(r.costCents).toBe(29999)
    expect(r.nextChargeDate).toBe('2027-03-04')
  })

  it('identifies carriers as Mobile / Utilities', () => {
    const r = parseReceiptText('Verizon Wireless bill\nAmount due: $145.00\nDue on 12/20/2026', TODAY)
    expect(r.category).toBe('Mobile / Utilities')
    expect(r.name).toBe('Verizon')
    expect(r.costCents).toBe(14500)
    expect(r.nextChargeDate).toBe('2026-12-20')
  })

  it('returns an empty-ish result for junk without throwing', () => {
    expect(() => parseReceiptText('', TODAY)).not.toThrow()
    expect(parseReceiptText('lorem ipsum', TODAY).costCents).toBeUndefined()
  })
})
