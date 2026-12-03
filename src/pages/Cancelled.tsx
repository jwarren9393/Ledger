import { SubscriptionCard } from '../components/SubscriptionCard'
import { Card, EmptyState, PageHeader, Stat } from '../components/ui'
import { useSubs } from '../hooks/useData'
import { daysBetween, todayISO } from '../lib/dates'
import { monthlyCents } from '../lib/finance'
import { fmtMoney, fmtMoneyShort } from '../lib/money'

export default function Cancelled() {
  const subs = useSubs()
  if (!subs) return null
  const today = todayISO()
  const cancelled = subs
    .filter((s) => s.status === 'cancelled')
    .sort((a, b) => (b.cancelledOn ?? '').localeCompare(a.cancelledOn ?? ''))

  const monthly = cancelled.reduce((n, s) => n + monthlyCents(s), 0)
  // Approximate money kept since each plan's paid access actually ended.
  const sinceEnded = cancelled.reduce((n, s) => {
    const end = s.accessEndDate ?? s.cancelledOn
    if (!end || end >= today) return n
    return n + (monthlyCents(s) * daysBetween(end, today)) / 30.4375
  }, 0)

  return (
    <>
      <PageHeader title="Cancelled & Past" subtitle="Access dates and former costs are preserved so you know exactly what you stopped." />
      {cancelled.length === 0 ? (
        <EmptyState title="Nothing cancelled yet" body="When you cancel a trial or subscription it moves here with its access-end date and monthly savings." />
      ) : (
        <>
          <Card className="mb-4 grid grid-cols-2 gap-4">
            <Stat label="Saved per month" value={fmtMoneyShort(monthly)} hint={`${fmtMoneyShort(monthly * 12)} per year · ${cancelled.length} cancelled`} tone="emerald" />
            <Stat label="Kept so far (approx.)" value={fmtMoney(Math.round(sinceEnded))} hint="since each access period ended" />
          </Card>
          <div className="grid gap-3 md:grid-cols-2">
            {cancelled.map((s) => (
              <SubscriptionCard key={s.id} sub={s} />
            ))}
          </div>
        </>
      )}
    </>
  )
}
