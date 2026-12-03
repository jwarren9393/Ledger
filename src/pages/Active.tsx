import { useMemo, useState } from 'react'
import { SubscriptionCard } from '../components/SubscriptionCard'
import { SubscriptionFormModal } from '../components/SubscriptionForm'
import { Button, EmptyState, PageHeader, Tabs } from '../components/ui'
import { useSubs } from '../hooks/useData'
import { summarizeBurn } from '../lib/finance'
import { fmtMoney } from '../lib/money'

type Filter = 'all' | 'manual' | 'autopay'

export default function Active() {
  const subs = useSubs()
  const [filter, setFilter] = useState<Filter>('all')
  const [adding, setAdding] = useState(false)
  const burn = useMemo(() => summarizeBurn(subs ?? []), [subs])
  if (!subs) return null

  const active = subs
    .filter((s) => s.status === 'active')
    .filter((s) => (filter === 'manual' ? !s.autopay : filter === 'autopay' ? s.autopay : true))
    .sort((a, b) => (a.nextChargeDate ?? '9999').localeCompare(b.nextChargeDate ?? '9999'))

  return (
    <>
      <PageHeader
        title="Subscriptions & Bills"
        subtitle={
          <>
            <b className="text-emerald-400">{fmtMoney(burn.billedMonthlyCents)}/mo</b> currently billed
            {burn.manualCount > 0 && <> · {burn.manualCount} paid manually</>}
            {burn.autopayDiscountMonthlyCents > 0 && <> · up to {fmtMoney(burn.autopayDiscountMonthlyCents)}/mo AutoPay savings</>}
          </>
        }
        actions={<Button variant="primary" onClick={() => setAdding(true)}>＋ Add</Button>}
      />
      <div className="mb-4">
        <Tabs
          value={filter}
          onChange={setFilter}
          tabs={[
            { id: 'all', label: 'All' },
            { id: 'manual', label: 'Manual' },
            { id: 'autopay', label: 'AutoPay' },
          ]}
        />
      </div>
      {active.length === 0 ? (
        <EmptyState
          title={filter === 'all' ? 'Nothing active yet' : 'Nothing matches this filter'}
          body="Add a subscription or recurring bill — or import one from a receipt screenshot."
          action={<Button variant="primary" onClick={() => setAdding(true)}>Add subscription</Button>}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {active.map((s) => (
            <SubscriptionCard key={s.id} sub={s} />
          ))}
        </div>
      )}
      <SubscriptionFormModal open={adding} onClose={() => setAdding(false)} />
    </>
  )
}
