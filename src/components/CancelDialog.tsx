import { useState } from 'react'
import type { Subscription } from '../db/types'
import { defaultAccessEnd, markCancelled } from '../lib/actions'
import { fmtDate, todayISO } from '../lib/dates'
import { fmtMoney } from '../lib/money'
import { monthlyCents } from '../lib/finance'
import { Button, Field, Input, Modal } from './ui'

/** Confirm cancelling: capture the access-end date so history is preserved. */
export function CancelDialog({ sub, onClose }: { sub: Subscription | null; onClose: () => void }) {
  return (
    <Modal open={!!sub} onClose={onClose} title={sub ? `Mark ${sub.name} cancelled` : ''}>
      {sub && <Inner key={sub.id} sub={sub} onClose={onClose} />}
    </Modal>
  )
}

function Inner({ sub, onClose }: { sub: Subscription; onClose: () => void }) {
  const [cancelledOn, setCancelledOn] = useState(todayISO())
  const [accessEnd, setAccessEnd] = useState(defaultAccessEnd(sub))
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-300">
        Moves it to <b>Cancelled</b>, stops reminders, and keeps your access-end date. You'll save{' '}
        <b className="text-emerald-400">{fmtMoney(monthlyCents(sub))}/mo</b>.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Cancelled on">
          <Input type="date" value={cancelledOn} onChange={(e) => setCancelledOn(e.target.value)} />
        </Field>
        <Field label="Access until" hint="Last day you can still use it">
          <Input type="date" value={accessEnd} onChange={(e) => setAccessEnd(e.target.value)} />
        </Field>
      </div>
      <p className="rounded-lg bg-zinc-900 p-3 text-sm text-zinc-300">
        Cancelled {fmtDate(cancelledOn)} — access until {fmtDate(accessEnd)}, no further charges.
      </p>
      <p className="text-xs text-amber-300">Remember to also cancel with the provider — Ledger only tracks it.</p>
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Keep</Button>
        <Button
          variant="danger"
          onClick={async () => {
            await markCancelled(sub.id, { cancelledOn, accessEndDate: accessEnd })
            onClose()
          }}
        >
          Mark cancelled
        </Button>
      </div>
    </div>
  )
}
