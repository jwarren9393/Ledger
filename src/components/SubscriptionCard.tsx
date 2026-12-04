import { useState } from 'react'
import { Link } from 'react-router-dom'
import { deleteRecord } from '../db/db'
import type { Subscription } from '../db/types'
import { useLookups } from '../hooks/useData'
import { markPaid, reactivate } from '../lib/actions'
import { advanceByCadence, daysBetween, fmtDate, relativeDays, todayISO } from '../lib/dates'
import { cardLabel, chargeCents, monthlyCents } from '../lib/finance'
import { fmtMoney } from '../lib/money'
import { CancelDialog } from './CancelDialog'
import { SubscriptionFormModal } from './SubscriptionForm'
import { Icon } from './icons'
import { Badge, Button, Card, cx } from './ui'

const CAD = { monthly: 'mo', quarterly: 'qtr', annual: 'yr' } as const

export function AutopayBadge({ sub }: { sub: Subscription }) {
  if (sub.autopay) return <Badge tone="emerald">AutoPay</Badge>
  return (
    <>
      <Badge tone="amber">Manual payment</Badge>
      {!!sub.autopayDiscountCents && <Badge tone="violet">AutoPay saves {fmtMoney(sub.autopayDiscountCents)}/mo</Badge>}
    </>
  )
}

function Meta({ sub }: { sub: Subscription }) {
  const { accountById, cardById } = useLookups()
  const acct = sub.accountId ? accountById.get(sub.accountId) : undefined
  const card = sub.paymentMethodId ? cardById.get(sub.paymentMethodId) : undefined
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
      <span>
        <span className="text-zinc-500">Login</span> {acct?.email ?? '—'}
      </span>
      <span>
        <span className="text-zinc-500">Platform</span> {sub.platform}
      </span>
      <span>
        <span className="text-zinc-500">Card</span>{' '}
        {card ? (
          <Link to={`/payments?card=${card.id}`} className="text-zinc-200 underline decoration-zinc-600 hover:text-emerald-400">
            {cardLabel(card)}
          </Link>
        ) : (
          '—'
        )}
      </span>
    </div>
  )
}

function Details({ sub }: { sub: Subscription }) {
  return (
    <>
      {sub.lineItems && sub.lineItems.length > 0 && (
        <ul className="mt-3 divide-y divide-zinc-800 rounded-lg bg-zinc-950/60 px-3 text-sm">
          {sub.lineItems.map((l, i) => (
            <li key={i} className="flex justify-between py-1.5">
              <span className="text-zinc-300">{l.label}</span>
              <span className="tabular-nums text-zinc-400">{fmtMoney(l.costCents)}</span>
            </li>
          ))}
        </ul>
      )}
      {sub.notes && <p className="mt-3 whitespace-pre-line rounded-lg bg-zinc-950/60 p-3 text-sm text-zinc-300">{sub.notes}</p>}
    </>
  )
}

function ManageLink({ sub, label = 'Manage / cancel' }: { sub: Subscription; label?: string }) {
  if (!sub.manageUrl) return null
  return (
    <a
      href={sub.manageUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3.5 py-2 text-sm text-zinc-100 ring-1 ring-inset ring-zinc-700 hover:bg-zinc-700"
    >
      {label} <Icon name="external" size={14} />
    </a>
  )
}

export function SubscriptionCard({ sub }: { sub: Subscription }) {
  const [editing, setEditing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const today = todayISO()
  const total = chargeCents(sub)

  async function remove() {
    if (confirm(`Delete "${sub.name}" permanently? (Cancel it instead to keep history.)`)) await deleteRecord('subscriptions', sub.id)
  }

  let body
  if (sub.status === 'trial') {
    const left = sub.trialEndDate ? daysBetween(today, sub.trialEndDate) : 99
    const urgent = left <= 2
    body = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx('rounded-lg px-3 py-1.5 text-sm font-bold ring-1 ring-inset', sub.autoConverts ? (urgent ? 'bg-red-600 text-white ring-red-400' : 'bg-amber-500 text-zinc-950 ring-amber-300') : 'bg-zinc-800 text-zinc-200 ring-zinc-600')}>
            {sub.autoConverts ? `Cancel Before ${fmtDate(sub.trialEndDate)}` : `Promo ends ${fmtDate(sub.trialEndDate)}`}
          </span>
          <span className="text-sm text-zinc-400">{relativeDays(sub.trialEndDate, today)}</span>
        </div>
        {sub.autoConverts ? (
          <p className="mt-2 text-sm text-amber-200">
            Auto-converts to <b>{fmtMoney(total)}/{CAD[sub.cadence]}</b> on <b>{sub.paymentMethodId ? <CardText id={sub.paymentMethodId} /> : 'an unknown card'}</b> — cancel first to avoid the charge.
          </p>
        ) : (
          <p className="mt-2 text-sm text-zinc-300">No auto-charge promo — it ends cleanly without billing. Regular price would be {fmtMoney(total)}/{CAD[sub.cadence]}.</p>
        )}
      </>
    )
  } else if (sub.status === 'cancelled') {
    body = (
      <>
        <p className="font-medium text-zinc-100">
          Cancelled {fmtDate(sub.cancelledOn)}
          {sub.accessEndDate ? ` — access until ${fmtDate(sub.accessEndDate)}` : ''}, no further charges
        </p>
        <p className="mt-1 text-sm text-zinc-400">
          {sub.accessEndDate && sub.accessEndDate >= today ? `Access ends ${relativeDays(sub.accessEndDate, today)}` : 'Access ended'} · was {fmtMoney(total)}/{CAD[sub.cadence]}
          {sub.cadence !== 'monthly' && ` (${fmtMoney(monthlyCents(sub))}/mo)`}
        </p>
      </>
    )
  } else {
    body = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="emerald">Active</Badge>
          <AutopayBadge sub={sub} />
        </div>
        <p className="mt-2 text-sm text-zinc-300">
          {sub.autopay ? 'Next charge' : 'Next due'} <b className="text-zinc-100">{fmtDate(sub.nextChargeDate)}</b>{' '}
          <span className="text-zinc-500">({relativeDays(sub.nextChargeDate, today)})</span>
          <span className="ml-2 text-zinc-500">
            base {fmtMoney(sub.costCents)}
            {sub.taxCents ? ` + tax ${fmtMoney(sub.taxCents)}` : ''}
          </span>
        </p>
      </>
    )
  }

  const priceTone = sub.status === 'cancelled' ? 'text-zinc-500 line-through' : 'text-zinc-50'

  return (
    <Card className={cx(sub.status === 'cancelled' && 'opacity-90')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-zinc-50">{sub.name}</h3>
          <div className="mt-0.5 flex flex-wrap gap-1.5 text-xs">
            <Badge>{sub.kind === 'bill' ? 'Bill' : 'Subscription'}</Badge>
            <Badge>{sub.category}</Badge>
          </div>
        </div>
        <div className="text-right">
          <div className={cx('text-lg font-bold tabular-nums', priceTone)}>{fmtMoney(total)}</div>
          <div className="text-xs text-zinc-500">per {sub.cadence === 'annual' ? 'year' : sub.cadence === 'quarterly' ? 'quarter' : 'month'}</div>
        </div>
      </div>

      <div className="mt-3">{body}</div>
      <Details sub={sub} />
      <Meta sub={sub} />

      <div className="mt-4 flex flex-wrap gap-2">
        {sub.status === 'trial' && (
          <>
            <ManageLink sub={sub} label="Cancel / manage" />
            <Button variant="danger" onClick={() => setCancelling(true)}>Mark Cancelled</Button>
            <Button onClick={() => void markPaid(sub.id)} title="The trial converted and was charged">Converted &amp; paid</Button>
          </>
        )}
        {sub.status === 'active' && (
          <>
            <Button variant="primary" onClick={() => void markPaid(sub.id)}>
              <Icon name="check" size={16} /> Mark Paid
            </Button>
            <ManageLink sub={sub} />
            <Button variant="danger" onClick={() => setCancelling(true)}>Mark Cancelled</Button>
          </>
        )}
        {sub.status === 'cancelled' && (
          <>
            <ManageLink sub={sub} label="Provider page" />
            <Button onClick={() => void reactivate(sub.id, advanceByCadence(today, sub.cadence))}>Resubscribed</Button>
          </>
        )}
        <Button variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit ${sub.name}`}>
          <Icon name="edit" size={16} /> Edit
        </Button>
        <Button variant="ghost" onClick={() => void remove()} aria-label={`Delete ${sub.name}`} className="text-red-300">
          <Icon name="trash" size={16} />
        </Button>
      </div>

      <SubscriptionFormModal open={editing} onClose={() => setEditing(false)} editing={sub} />
      <CancelDialog sub={cancelling ? sub : null} onClose={() => setCancelling(false)} />
    </Card>
  )
}

function CardText({ id }: { id: string }) {
  const { cardById } = useLookups()
  return <>{cardLabel(cardById.get(id))}</>
}
