import { useMemo, useState } from 'react'
import { useSubs } from '../hooks/useData'
import { collectBanner, type DueItem } from '../lib/reminders'
import { markPaid } from '../lib/actions'
import { fmtMoney } from '../lib/money'
import { chargeCents } from '../lib/finance'
import { todayISO } from '../lib/dates'
import { CancelDialog } from './CancelDialog'
import { Button, cx } from './ui'
import type { Subscription } from '../db/types'

const KIND_LABEL = { 'trial-end': 'Trial ends', renewal: 'Renews', 'manual-due': 'Bill due' } as const

/** In-app Today / Tomorrow banner shown on launch. Works even if notifications are blocked. */
export function TodayBanner() {
  const subs = useSubs()
  const [hidden, setHidden] = useState<string | null>(() => sessionStorage.getItem('ledger.bannerHidden'))
  const [cancelling, setCancelling] = useState<Subscription | null>(null)
  const today = todayISO()
  const { today: dueToday, tomorrow } = useMemo(() => collectBanner(subs ?? [], today), [subs, today])

  const total = dueToday.length + tomorrow.length
  if (!total || hidden === `${today}:${total}`) return null

  const row = (i: DueItem, when: 'Today' | 'Tomorrow') => (
    <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <div className="min-w-0">
        <span className={cx('mr-2 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase', when === 'Today' ? 'bg-red-900 text-red-200' : 'bg-amber-900 text-amber-200')}>{when}</span>
        <span className="font-medium text-zinc-100">{i.sub.name}</span>
        <span className="ml-2 text-sm text-zinc-300">
          {KIND_LABEL[i.kind]} · {fmtMoney(chargeCents(i.sub))}
          {i.kind === 'manual-due' && ' · pay manually'}
          {i.kind === 'trial-end' && i.sub.autoConverts && ' · will auto-charge'}
        </span>
      </div>
      <div className="flex gap-1.5">
        {i.kind === 'trial-end' ? (
          i.sub.manageUrl && (
            <a href={i.sub.manageUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs ring-1 ring-zinc-700 hover:bg-zinc-700">
              Cancel page ↗
            </a>
          )
        ) : (
          <Button size="sm" variant="primary" onClick={() => void markPaid(i.sub.id)}>
            Mark Paid
          </Button>
        )}
        <Button size="sm" variant="danger" onClick={() => setCancelling(i.sub)}>
          Mark Cancelled
        </Button>
      </div>
    </li>
  )

  return (
    <div className="mb-4 rounded-xl border border-amber-800/70 bg-amber-950/40 p-3">
      <div className="flex items-start justify-between">
        <div className="text-sm font-semibold text-amber-200">Heads up — {total} item{total > 1 ? 's' : ''} due soon</div>
        <button className="rounded px-1 text-amber-300 hover:bg-amber-900" aria-label="Dismiss" onClick={() => {
          sessionStorage.setItem('ledger.bannerHidden', `${today}:${total}`)
          setHidden(`${today}:${total}`)
        }}>
          ✕
        </button>
      </div>
      <ul className="divide-y divide-amber-900/50">
        {dueToday.map((i) => row(i, 'Today'))}
        {tomorrow.map((i) => row(i, 'Tomorrow'))}
      </ul>
      <CancelDialog sub={cancelling} onClose={() => setCancelling(null)} />
    </div>
  )
}
