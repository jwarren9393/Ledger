import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DeclineFormModal } from '../components/DeclineForm'
import { Badge, Button, Card, cx, EmptyState, Field, Input, Modal, PageHeader, Select } from '../components/ui'
import { db, deleteRecord } from '../db/db'
import { CARD_NETWORKS, type Account, type CardNetwork, type PaymentMethod } from '../db/types'
import { useAlerts, useLookups, useSubs } from '../hooks/useData'
import { uid } from '../lib/actions'
import { fmtDate } from '../lib/dates'
import { cardExpiry, cardLabel, chargeCents, monthlyCents } from '../lib/finance'
import { fmtMoney } from '../lib/money'

export default function Payments() {
  const subs = useSubs()
  const alerts = useAlerts()
  const { accounts, cards, accountById, cardById } = useLookups()
  const [params, setParams] = useSearchParams()
  const cardFilter = params.get('card') ?? ''
  const emailFilter = params.get('email') ?? ''
  const [showCancelled, setShowCancelled] = useState(false)
  const [cardModal, setCardModal] = useState<PaymentMethod | 'new' | null>(null)
  const [acctModal, setAcctModal] = useState<Account | 'new' | null>(null)
  const [decline, setDecline] = useState<string | null>(null)

  const setFilter = (key: 'card' | 'email', value: string) => {
    const next = new URLSearchParams(params)
    if (!value || next.get(key) === value) next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  const live = useMemo(() => (subs ?? []).filter((s) => s.status !== 'cancelled'), [subs])
  const rows = useMemo(
    () =>
      (subs ?? [])
        .filter((s) => showCancelled || s.status !== 'cancelled')
        .filter((s) => !cardFilter || s.paymentMethodId === cardFilter)
        .filter((s) => !emailFilter || s.accountId === emailFilter)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [subs, showCancelled, cardFilter, emailFilter],
  )

  if (!subs) return null
  const activeCard = cardFilter ? cardById.get(cardFilter) : undefined
  const exposure = rows.filter((s) => s.status !== 'cancelled')
  const exposureMonthly = exposure.reduce((n, s) => n + (s.status === 'trial' && !s.autoConverts ? 0 : monthlyCents(s)), 0)
  const nextHit = [...exposure].filter((s) => s.nextChargeDate).sort((a, b) => a.nextChargeDate!.localeCompare(b.nextChargeDate!))[0]
  const openDeclines = (alerts ?? []).filter((a) => a.type === 'decline' && !a.resolved)

  return (
    <>
      <PageHeader
        title="Cards & Accounts"
        subtitle="Tap a card to see everything that breaks if it declines, expires or gets replaced."
        actions={
          <>
            <Button onClick={() => setAcctModal('new')}>＋ Email</Button>
            <Button variant="primary" onClick={() => setCardModal('new')}>＋ Card</Button>
          </>
        }
      />

      {/* Card chips */}
      <section aria-label="Cards" className="mb-4">
        {cards.length === 0 ? (
          <EmptyState title="No cards yet" body="Add the cards you pay with (last 4 digits only) to map subscriptions to them." action={<Button variant="primary" onClick={() => setCardModal('new')}>Add a card</Button>} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((c) => {
              const on = live.filter((s) => s.paymentMethodId === c.id)
              const monthly = on.reduce((n, s) => n + (s.status === 'trial' && !s.autoConverts ? 0 : monthlyCents(s)), 0)
              const exp = cardExpiry(c)
              const selected = cardFilter === c.id
              const hasDecline = openDeclines.some((a) => a.paymentMethodId === c.id)
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setFilter('card', c.id)}
                  className={cx('rounded-xl border p-4 text-left transition-colors', selected ? 'border-emerald-500 bg-emerald-950/30' : 'border-zinc-800 bg-zinc-900/70 hover:border-zinc-600')}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-base font-semibold">{cardLabel(c)}</span>
                    <span className="text-xs text-zinc-400">{c.expMonth && c.expYear ? `exp ${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}` : 'no expiry'}</span>
                  </div>
                  {c.nickname && <div className="text-xs text-zinc-400">{c.nickname}</div>}
                  <div className="mt-2 text-sm text-zinc-300">
                    {on.length} item{on.length === 1 ? '' : 's'} · <b>{fmtMoney(monthly)}</b>/mo
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {exp === 'expired' && <Badge tone="red">Expired</Badge>}
                    {exp === 'soon' && <Badge tone="amber">Expires within 60 days</Badge>}
                    {hasDecline && <Badge tone="red">Open decline</Badge>}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      {/* Blast radius */}
      {activeCard && (
        <Card className="mb-4 border-emerald-800/70">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-emerald-300">If {cardLabel(activeCard)} fails or is replaced…</h2>
              <p className="mt-1 text-sm text-zinc-300">
                <b>{exposure.length}</b> item{exposure.length === 1 ? '' : 's'} affected · <b>{fmtMoney(exposureMonthly)}</b>/mo at risk
                {nextHit && (
                  <>
                    {' '}· first hit: <b>{nextHit.name}</b> on {fmtDate(nextHit.nextChargeDate)}
                  </>
                )}
              </p>
              {exposure.some((s) => !s.autopay && s.status === 'active') && (
                <p className="mt-1 text-xs text-zinc-400">Manual bills on this card won't auto-fail but will need a new card when you pay them.</p>
              )}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="danger" onClick={() => setDecline(activeCard.id)}>Log decline</Button>
              <Button size="sm" onClick={() => setCardModal(activeCard)}>Edit card</Button>
              <Button size="sm" variant="ghost" onClick={() => setFilter('card', '')}>Clear filter</Button>
            </div>
          </div>
        </Card>
      )}

      {/* Email filter + toggle */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-zinc-400">Account email:</span>
        {accounts.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={emailFilter === a.id}
            onClick={() => setFilter('email', a.id)}
            className={cx('rounded-full px-2.5 py-1 text-xs ring-1 ring-inset', emailFilter === a.id ? 'bg-emerald-900 text-emerald-200 ring-emerald-700' : 'bg-zinc-900 text-zinc-300 ring-zinc-700 hover:bg-zinc-800')}
          >
            {a.email}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-xs text-zinc-300">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> Show cancelled
        </label>
      </div>

      {/* Matrix */}
      {rows.length === 0 ? (
        <EmptyState title="Nothing matches" body="No subscriptions are tied to this selection." />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-zinc-800 md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-900 text-xs uppercase tracking-wide text-zinc-400">
                <tr>
                  <th className="px-3 py-2">Service</th>
                  <th className="px-3 py-2">Account email / login</th>
                  <th className="px-3 py-2">Billing platform</th>
                  <th className="px-3 py-2">Card on file</th>
                  <th className="px-3 py-2 text-right">Charge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {rows.map((s) => {
                  const c = s.paymentMethodId ? cardById.get(s.paymentMethodId) : undefined
                  const a = s.accountId ? accountById.get(s.accountId) : undefined
                  return (
                    <tr key={s.id} className={cx('hover:bg-zinc-900/60', s.status === 'cancelled' && 'opacity-50')}>
                      <td className="px-3 py-2">
                        <div className="font-medium">{s.name}</div>
                        <div className="text-xs text-zinc-500">{s.status === 'trial' ? 'trial' : s.status === 'cancelled' ? 'cancelled' : s.autopay ? 'AutoPay' : 'manual'}</div>
                      </td>
                      <td className="px-3 py-2 text-zinc-300">{a?.email ?? <span className="text-zinc-600">—</span>}</td>
                      <td className="px-3 py-2 text-zinc-300">{s.platform}</td>
                      <td className="px-3 py-2">
                        {c ? (
                          <button type="button" className="text-zinc-100 underline decoration-zinc-600 hover:text-emerald-400" onClick={() => setFilter('card', c.id)}>
                            {cardLabel(c)}
                          </button>
                        ) : (
                          <Badge tone="amber">No card set</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(chargeCents(s))}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <ul className="space-y-2 md:hidden">
            {rows.map((s) => {
              const c = s.paymentMethodId ? cardById.get(s.paymentMethodId) : undefined
              const a = s.accountId ? accountById.get(s.accountId) : undefined
              return (
                <li key={s.id} className={cx('rounded-xl border border-zinc-800 bg-zinc-900/70 p-3', s.status === 'cancelled' && 'opacity-50')}>
                  <div className="flex justify-between">
                    <span className="font-medium">{s.name}</span>
                    <span className="tabular-nums">{fmtMoney(chargeCents(s))}</span>
                  </div>
                  <div className="mt-1 text-xs text-zinc-400">{a?.email ?? 'no login set'} · {s.platform}</div>
                  <div className="mt-1 text-xs">
                    {c ? (
                      <button type="button" className="text-emerald-300 underline" onClick={() => setFilter('card', c.id)}>{cardLabel(c)}</button>
                    ) : (
                      <span className="text-amber-300">No card set</span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {/* Accounts */}
      <h2 className="mb-2 mt-8 text-sm font-semibold text-zinc-200">Account emails</h2>
      {accounts.length === 0 ? (
        <p className="text-sm text-zinc-400">No emails saved yet — they're created when you add a subscription.</p>
      ) : (
        <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">
          {accounts.map((a) => {
            const n = live.filter((s) => s.accountId === a.id).length
            return (
              <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm">{a.email}</div>
                  <div className="text-xs text-zinc-500">{a.label ? `${a.label} · ` : ''}{n} active item{n === 1 ? '' : 's'}</div>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setFilter('email', a.id)}>Filter</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAcctModal(a)}>Edit</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-6 text-xs text-zinc-500">
        Declines: see the <Link to="/alerts" className="underline">alert log</Link>. Only the last 4 digits of a card are ever stored.
      </p>

      <CardModal state={cardModal} onClose={() => setCardModal(null)} onDeleted={() => setFilter('card', '')} />
      <AccountModal state={acctModal} onClose={() => setAcctModal(null)} />
      <DeclineFormModal open={!!decline} onClose={() => setDecline(null)} cardId={decline ?? undefined} />
    </>
  )
}

function CardModal({ state, onClose, onDeleted }: { state: PaymentMethod | 'new' | null; onClose: () => void; onDeleted: () => void }) {
  const editing = state && state !== 'new' ? state : undefined
  return (
    <Modal open={!!state} onClose={onClose} title={editing ? `Edit ${cardLabel(editing)}` : 'Add card'}>
      {state && <CardForm key={editing?.id ?? 'new'} editing={editing} onClose={onClose} onDeleted={onDeleted} />}
    </Modal>
  )
}

function CardForm({ editing, onClose, onDeleted }: { editing?: PaymentMethod; onClose: () => void; onDeleted: () => void }) {
  const [network, setNetwork] = useState<CardNetwork>(editing?.network ?? 'Visa')
  const [last4, setLast4] = useState(editing?.last4 ?? '')
  const [exp, setExp] = useState(editing?.expMonth && editing.expYear ? `${String(editing.expMonth).padStart(2, '0')}/${String(editing.expYear).slice(-2)}` : '')
  const [nickname, setNickname] = useState(editing?.nickname ?? '')
  const [error, setError] = useState<string>()

  async function save() {
    if (!/^\d{4}$/.test(last4)) return setError('Last 4 must be exactly 4 digits.')
    const m = exp.trim().match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/)
    if (exp.trim() && (!m || +m[1] < 1 || +m[1] > 12)) return setError('Expiry should look like MM/YY.')
    await db.payment_methods.put({
      ...(editing ?? { id: uid(), createdAt: Date.now() }),
      updatedAt: Date.now(),
      network,
      last4,
      expMonth: m ? +m[1] : undefined,
      expYear: m ? (m[2].length === 2 ? 2000 + +m[2] : +m[2]) : undefined,
      nickname: nickname.trim() || undefined,
    })
    onClose()
  }

  async function remove() {
    if (!editing) return
    const n = await db.subscriptions.where('paymentMethodId').equals(editing.id).count()
    if (!confirm(`Delete ${cardLabel(editing)}? ${n} subscription${n === 1 ? '' : 's'} will be left with no card.`)) return
    await db.transaction('rw', db.payment_methods, db.subscriptions, db.tombstones, async () => {
      await db.subscriptions.where('paymentMethodId').equals(editing.id).modify({ paymentMethodId: undefined })
      await deleteRecord('payment_methods', editing.id)
    })
    onDeleted()
    onClose()
  }

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Network">
          <Select value={network} onChange={(e) => setNetwork(e.target.value as CardNetwork)}>
            {CARD_NETWORKS.map((n) => <option key={n}>{n}</option>)}
          </Select>
        </Field>
        <Field label="Last 4 digits">
          <Input inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))} placeholder="0741" autoFocus />
        </Field>
        <Field label="Expires (MM/YY)">
          <Input value={exp} onChange={(e) => setExp(e.target.value)} placeholder="09/28" />
        </Field>
        <Field label="Nickname (optional)">
          <Input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="Everyday card" />
        </Field>
      </div>
      <p className="text-xs text-zinc-500">Never enter the full card number or CVV — Ledger only needs the last 4.</p>
      {error && <p role="alert" className="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex justify-between gap-2">
        {editing ? <Button variant="danger" onClick={() => void remove()}>Delete</Button> : <span />}
        <div className="flex gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Save</Button>
        </div>
      </div>
    </form>
  )
}

function AccountModal({ state, onClose }: { state: Account | 'new' | null; onClose: () => void }) {
  const editing = state && state !== 'new' ? state : undefined
  return (
    <Modal open={!!state} onClose={onClose} title={editing ? 'Edit account email' : 'Add account email'}>
      {state && <AccountForm key={editing?.id ?? 'new'} editing={editing} onClose={onClose} />}
    </Modal>
  )
}

function AccountForm({ editing, onClose }: { editing?: Account; onClose: () => void }) {
  const [email, setEmail] = useState(editing?.email ?? '')
  const [label, setLabel] = useState(editing?.label ?? '')
  const [error, setError] = useState<string>()
  async function save() {
    const e = email.trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(e)) return setError('Enter a valid email.')
    const dupe = await db.accounts.where('email').equals(e).first()
    if (dupe && dupe.id !== editing?.id) return setError('That email already exists.')
    await db.accounts.put({ ...(editing ?? { id: uid(), createdAt: Date.now() }), updatedAt: Date.now(), email: e, label: label.trim() || undefined })
    onClose()
  }
  async function remove() {
    if (!editing || !confirm(`Delete ${editing.email}? Linked subscriptions keep existing but lose their login.`)) return
    await db.transaction('rw', db.accounts, db.subscriptions, db.tombstones, async () => {
      await db.subscriptions.where('accountId').equals(editing.id).modify({ accountId: undefined })
      await deleteRecord('accounts', editing.id)
    })
    onClose()
  }
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <Field label="Email / login"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
      <Field label="Label (optional)"><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Personal, Work…" /></Field>
      {error && <p role="alert" className="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex justify-between gap-2">
        {editing ? <Button variant="danger" onClick={() => void remove()}>Delete</Button> : <span />}
        <div className="flex gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Save</Button>
        </div>
      </div>
    </form>
  )
}
