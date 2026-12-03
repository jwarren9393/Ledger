import { useState } from 'react'
import { SubscriptionCard } from '../components/SubscriptionCard'
import { SubscriptionFormModal } from '../components/SubscriptionForm'
import { Button, EmptyState, PageHeader } from '../components/ui'
import { useSubs } from '../hooks/useData'
import { monthlyCents } from '../lib/finance'
import { fmtMoney } from '../lib/money'

export default function Trials() {
  const subs = useSubs()
  const [adding, setAdding] = useState(false)
  if (!subs) return null

  const trials = subs
    .filter((s) => s.status === 'trial')
    .sort((a, b) => (a.trialEndDate ?? '9999').localeCompare(b.trialEndDate ?? '9999'))
  const risk = trials.filter((t) => t.autoConverts).reduce((n, t) => n + monthlyCents(t), 0)

  return (
    <>
      <PageHeader
        title="Active Trials"
        subtitle={
          trials.length ? (
            <>
              Sorted by end date. <b className="text-amber-300">{fmtMoney(risk)}/mo</b> starts billing if you cancel nothing.
            </>
          ) : (
            'Cancel before renewal — nothing sneaks onto your card.'
          )
        }
        actions={<Button variant="primary" onClick={() => setAdding(true)}>＋ Add trial</Button>}
      />
      {trials.length === 0 ? (
        <EmptyState title="No active trials" body="Add a free trial or promo to get a Cancel Before date and a reminder exactly one day ahead." action={<Button variant="primary" onClick={() => setAdding(true)}>Add a trial</Button>} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {trials.map((s) => (
            <SubscriptionCard key={s.id} sub={s} />
          ))}
        </div>
      )}
      <SubscriptionFormModal open={adding} onClose={() => setAdding(false)} draft={{ status: 'trial', autoConverts: true }} title="Add trial" />
    </>
  )
}
