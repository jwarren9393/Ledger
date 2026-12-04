import { useState } from 'react'
import { db } from '../db/db'
import type { AlertEntry } from '../db/types'
import { useLookups, useSubs } from '../hooks/useData'
import { uid } from '../lib/actions'
import { isValidISO, todayISO } from '../lib/dates'
import { cardLabel } from '../lib/finance'
import { Button, Field, Input, Modal, Select, Textarea } from './ui'

export function DeclineFormModal({ open, onClose, cardId, editing }: { open: boolean; onClose: () => void; cardId?: string; editing?: AlertEntry | null }) {
  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit decline alert' : 'Log card decline / billing alert'}>
      {open && <Form key={editing?.id ?? cardId ?? 'new'} cardId={cardId} editing={editing ?? undefined} onClose={onClose} />}
    </Modal>
  )
}

function Form({ cardId, editing, onClose }: { cardId?: string; editing?: AlertEntry; onClose: () => void }) {
  const { cards } = useLookups()
  const subs = useSubs() ?? []
  const [card, setCard] = useState(editing?.paymentMethodId ?? cardId ?? '')
  const [date, setDate] = useState(editing?.date ?? todayISO())
  const [message, setMessage] = useState(editing?.message ?? '')
  const [resolved, setResolved] = useState(editing?.resolved ?? false)
  const onCard = (id: string) => subs.filter((s) => s.paymentMethodId === id && s.status !== 'cancelled').map((s) => s.id)
  const [picked, setPicked] = useState<Set<string>>(new Set(editing?.subscriptionIds ?? (cardId ? onCard(cardId) : [])))
  const [error, setError] = useState<string>()

  const candidates = subs.filter((s) => s.status !== 'cancelled').sort((a, b) => Number(b.paymentMethodId === card) - Number(a.paymentMethodId === card) || a.name.localeCompare(b.name))

  async function save() {
    if (!card) return setError('Pick the card that declined.')
    if (!isValidISO(date)) return setError('Pick a valid date.')
    await db.alerts.put({
      ...(editing ?? { id: uid(), createdAt: Date.now() }),
      updatedAt: Date.now(),
      type: 'decline',
      date,
      paymentMethodId: card,
      subscriptionIds: [...picked],
      message: message.trim() || undefined,
      resolved,
    })
    onClose()
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Card">
          <Select
            value={card}
            onChange={(e) => {
              setCard(e.target.value)
              setPicked(new Set(onCard(e.target.value)))
            }}
          >
            <option value="">Select…</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {cardLabel(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="What happened?">
        <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Declined at Google Play — bank flagged it" />
      </Field>
      <fieldset>
        <legend className="mb-1 text-xs font-medium text-zinc-300">Affected subscriptions {card && '(defaults to everything on this card)'}</legend>
        <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-zinc-800 p-2">
          {candidates.length === 0 && <p className="text-sm text-zinc-500">No subscriptions yet.</p>}
          {candidates.map((s) => (
            <label key={s.id} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-zinc-900">
              <input
                type="checkbox"
                checked={picked.has(s.id)}
                onChange={(e) =>
                  setPicked((p) => {
                    const n = new Set(p)
                    if (e.target.checked) n.add(s.id)
                    else n.delete(s.id)
                    return n
                  })
                }
              />
              <span className="flex-1">{s.name}</span>
              {s.paymentMethodId === card && <span className="text-xs text-emerald-400">on this card</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={resolved} onChange={(e) => setResolved(e.target.checked)} /> Resolved (card fixed / payment re-run)
      </label>
      {error && <p role="alert" className="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary">Save alert</Button>
      </div>
    </form>
  )
}
