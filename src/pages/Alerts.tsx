import { useState } from 'react'
import { DeclineFormModal } from '../components/DeclineForm'
import { Badge, Button, Card, EmptyState, PageHeader } from '../components/ui'
import { db, deleteRecord } from '../db/db'
import type { AlertEntry } from '../db/types'
import { useAlerts, useLookups, useSubs } from '../hooks/useData'
import { fmtDate } from '../lib/dates'
import { cardLabel } from '../lib/finance'

export default function Alerts() {
  const alerts = useAlerts()
  const subs = useSubs()
  const { cardById } = useLookups()
  const [modal, setModal] = useState<{ editing?: AlertEntry } | null>(null)
  if (!alerts || !subs) return null

  const declines = alerts.filter((a) => a.type === 'decline')
  const reminders = alerts.filter((a) => a.type === 'reminder').slice(0, 15)
  const name = new Map(subs.map((s) => [s.id, s.name]))

  return (
    <>
      <PageHeader
        title="Decline & Billing Alerts"
        subtitle="Log card declines and see exactly which subscriptions they hit."
        actions={<Button variant="primary" onClick={() => setModal({})}>＋ Log decline</Button>}
      />
      {declines.length === 0 ? (
        <EmptyState title="No declines logged" body="If a card declines or a provider emails a billing problem, log it here and link the affected subscriptions." />
      ) : (
        <ul className="space-y-3">
          {declines.map((a) => {
            const card = a.paymentMethodId ? cardById.get(a.paymentMethodId) : undefined
            return (
              <li key={a.id}>
                <Card className={a.resolved ? 'opacity-70' : 'border-red-900/70'}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{card ? cardLabel(card) : 'Deleted card'}</span>
                        <Badge tone={a.resolved ? 'emerald' : 'red'}>{a.resolved ? 'Resolved' : 'Open'}</Badge>
                      </div>
                      <div className="text-xs text-zinc-500">{fmtDate(a.date)}</div>
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => void db.alerts.update(a.id, { resolved: !a.resolved })}>{a.resolved ? 'Reopen' : 'Mark resolved'}</Button>
                      <Button size="sm" variant="ghost" onClick={() => setModal({ editing: a })}>Edit</Button>
                      <Button size="sm" variant="ghost" className="text-red-300" aria-label="Delete alert" onClick={() => confirm('Delete this alert?') && void deleteRecord('alerts', a.id)}>✕</Button>
                    </div>
                  </div>
                  {a.message && <p className="mt-2 text-sm text-zinc-300">{a.message}</p>}
                  {!!a.subscriptionIds?.length && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <span className="text-xs text-zinc-500">Affected:</span>
                      {a.subscriptionIds.map((id) => (
                        <Badge key={id} tone="amber">{name.get(id) ?? 'Deleted item'}</Badge>
                      ))}
                    </div>
                  )}
                </Card>
              </li>
            )
          })}
        </ul>
      )}

      {reminders.length > 0 && (
        <>
          <h2 className="mb-2 mt-8 text-sm font-semibold text-zinc-200">Recent reminders sent</h2>
          <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 text-sm">
            {reminders.map((r) => (
              <li key={r.id} className="flex justify-between px-3 py-2">
                <span>{name.get(r.subscriptionId ?? '') ?? 'Deleted item'} · {r.reminderKind}</span>
                <span className="text-zinc-500">sent {fmtDate(r.date)} for {fmtDate(r.dueDate)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <DeclineFormModal open={!!modal} onClose={() => setModal(null)} editing={modal?.editing} />
    </>
  )
}
