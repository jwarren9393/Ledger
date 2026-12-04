import { useEffect, useMemo, useState } from 'react'
import { db } from '../db/db'
import {
  CARD_NETWORKS,
  CATEGORIES,
  PLATFORMS,
  type Cadence,
  type CardNetwork,
  type Category,
  type LineItem,
  type Platform,
  type SubKind,
  type Subscription,
} from '../db/types'
import { useLookups } from '../hooks/useData'
import { uid } from '../lib/actions'
import { isValidISO, todayISO } from '../lib/dates'
import { centsToInput, fmtMoney, parseMoney } from '../lib/money'
import { Button, Field, Input, Modal, Select, Textarea, Toggle } from './ui'

/** Pre-fill payload: a (partial) subscription plus loose account/card hints from the importer. */
export interface SubDraft extends Partial<Subscription> {
  accountEmail?: string
  cardNetwork?: CardNetwork
  cardLast4?: string
  cardExp?: string
}

interface Props {
  open: boolean
  onClose: () => void
  /** Existing record being edited. */
  editing?: Subscription | null
  /** Pre-filled values for a NEW record (e.g. from receipt import). */
  draft?: SubDraft | null
  onSaved?: (s: Subscription) => void
  title?: string
}

export function SubscriptionFormModal({ open, onClose, editing, draft, onSaved, title }: Props) {
  return (
    <Modal open={open} onClose={onClose} wide title={title ?? (editing ? `Edit ${editing.name}` : 'Add subscription or bill')}>
      {open && <Form key={editing?.id ?? 'new'} editing={editing ?? undefined} draft={draft ?? undefined} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  )
}

function parseExp(v: string): { expMonth?: number; expYear?: number } {
  const m = v.trim().match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/)
  if (!m || +m[1] < 1 || +m[1] > 12) return {}
  return { expMonth: +m[1], expYear: m[2].length === 2 ? 2000 + +m[2] : +m[2] }
}

function Form({ editing, draft, onClose, onSaved }: { editing?: Subscription; draft?: SubDraft; onClose: () => void; onSaved?: (s: Subscription) => void }) {
  const { accounts, cards } = useLookups()
  const src: SubDraft = editing ?? draft ?? {}

  // Resolve importer hints to existing records when possible.
  const hintedAccount = useMemo(
    () => (src.accountEmail ? accounts.find((a) => a.email.toLowerCase() === src.accountEmail!.toLowerCase())?.id : undefined),
    [accounts, src.accountEmail],
  )
  const hintedCard = useMemo(
    () => (src.cardLast4 ? cards.find((c) => c.last4 === src.cardLast4 && (!src.cardNetwork || c.network === src.cardNetwork))?.id : undefined),
    [cards, src.cardLast4, src.cardNetwork],
  )

  const [name, setName] = useState(src.name ?? '')
  const [kind, setKind] = useState<SubKind>(src.kind ?? 'subscription')
  const [category, setCategory] = useState<Category>(src.category ?? 'Digital Subscriptions')
  const [status, setStatus] = useState<'trial' | 'active' | 'cancelled'>(src.status ?? 'active')
  const [cost, setCost] = useState(centsToInput(src.costCents))
  const [tax, setTax] = useState(src.taxCents ? centsToInput(src.taxCents) : '')
  const [cadence, setCadence] = useState<Cadence>(src.cadence ?? 'monthly')
  const [nextCharge, setNextCharge] = useState(src.nextChargeDate ?? '')
  const [autopay, setAutopay] = useState(src.autopay ?? true)
  const [discount, setDiscount] = useState(centsToInput(src.autopayDiscountCents))
  const [trialEnd, setTrialEnd] = useState(src.trialEndDate ?? '')
  const [autoConverts, setAutoConverts] = useState(src.autoConverts ?? true)
  const [cancelledOn, setCancelledOn] = useState(src.cancelledOn ?? '')
  const [accessEnd, setAccessEnd] = useState(src.accessEndDate ?? '')
  const [platform, setPlatform] = useState<Platform>(src.platform ?? 'Direct merchant')
  const [manageUrl, setManageUrl] = useState(src.manageUrl ?? '')
  const [notes, setNotes] = useState(src.notes ?? '')
  const [lines, setLines] = useState<{ label: string; cost: string }[]>((src.lineItems ?? []).map((l) => ({ label: l.label, cost: centsToInput(l.costCents) })))

  const [accountSel, setAccountSel] = useState<string>(src.accountId ?? hintedAccount ?? (src.accountEmail ? '__new' : ''))
  const [newEmail, setNewEmail] = useState(src.accountEmail ?? '')
  const [cardSel, setCardSel] = useState<string>(src.paymentMethodId ?? hintedCard ?? (src.cardLast4 ? '__new' : ''))
  const [newNetwork, setNewNetwork] = useState<CardNetwork>(src.cardNetwork ?? 'Visa')
  const [newLast4, setNewLast4] = useState(src.cardLast4 ?? '')
  const [newExp, setNewExp] = useState(src.cardExp ?? '')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  // Lookups load asynchronously: once an imported email/card matches an existing record, select it
  // instead of offering to create a duplicate.
  useEffect(() => {
    if (accountSel === '__new' && hintedAccount) setAccountSel(hintedAccount)
  }, [accountSel, hintedAccount])
  useEffect(() => {
    if (cardSel === '__new' && hintedCard) setCardSel(hintedCard)
  }, [cardSel, hintedCard])

  const isTrial = status === 'trial'
  const isCancelled = status === 'cancelled'
  const lineTotal = lines.reduce((n, l) => n + (parseMoney(l.cost) ?? 0), 0)

  async function save() {
    setError(undefined)
    const costCents = parseMoney(cost)
    if (!name.trim()) return setError('Give it a name.')
    if (costCents === undefined || costCents < 0) return setError('Enter a valid price (use 0 for a free promo).')
    if (isTrial && !isValidISO(trialEnd)) return setError('Trials need a trial end date.')
    if (status === 'active' && !isValidISO(nextCharge)) return setError('Active items need a next charge / due date.')
    if (accountSel === '__new' && !/^\S+@\S+\.\S+$/.test(newEmail.trim())) return setError('Enter a valid account email.')
    if (cardSel === '__new' && !/^\d{4}$/.test(newLast4)) return setError('Card last 4 must be exactly 4 digits.')
    if (cardSel === '__new' && newExp && !parseExp(newExp).expMonth) return setError('Card expiry should look like MM/YY.')
    if (manageUrl && !/^https?:\/\//i.test(manageUrl)) return setError('Manage URL must start with http:// or https://')

    setSaving(true)
    try {
      let accountId = accountSel && accountSel !== '__new' ? accountSel : undefined
      let paymentMethodId = cardSel && cardSel !== '__new' ? cardSel : undefined
      const sub = await db.transaction('rw', db.accounts, db.payment_methods, db.subscriptions, async () => {
        if (accountSel === '__new') {
          const email = newEmail.trim().toLowerCase()
          const existing = await db.accounts.where('email').equals(email).first()
          accountId = existing?.id ?? uid()
          if (!existing) await db.accounts.add({ id: accountId, email, createdAt: Date.now(), updatedAt: Date.now() })
        }
        if (cardSel === '__new') {
          const existing = (await db.payment_methods.where('last4').equals(newLast4).toArray()).find((c) => c.network === newNetwork)
          paymentMethodId = existing?.id ?? uid()
          if (!existing) await db.payment_methods.add({ id: paymentMethodId, network: newNetwork, last4: newLast4, ...parseExp(newExp), createdAt: Date.now(), updatedAt: Date.now() })
        }
        const lineItems: LineItem[] = lines.filter((l) => l.label.trim()).map((l) => ({ label: l.label.trim(), costCents: parseMoney(l.cost) ?? 0 }))
        const now = Date.now()
        const rec: Subscription = {
          ...(editing ?? { id: uid(), createdAt: now }),
          name: name.trim(),
          kind,
          category,
          status,
          costCents,
          taxCents: parseMoney(tax) ?? 0,
          cadence,
          autopay: isTrial ? autoConverts : autopay,
          autopayDiscountCents: !autopay && !isTrial ? parseMoney(discount) || undefined : undefined,
          nextChargeDate: isTrial ? (autoConverts ? trialEnd : undefined) : isCancelled ? undefined : nextCharge,
          trialEndDate: isTrial ? trialEnd : undefined,
          autoConverts: isTrial ? autoConverts : undefined,
          cancelledOn: isCancelled ? cancelledOn || todayISO() : undefined,
          accessEndDate: isCancelled ? accessEnd || undefined : undefined,
          accountId,
          paymentMethodId,
          platform,
          manageUrl: manageUrl.trim() || undefined,
          lineItems: lineItems.length ? lineItems : undefined,
          notes: notes.trim() || undefined,
          updatedAt: now,
        }
        await db.subscriptions.put(rec)
        return rec
      })
      onSaved?.(sub)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Service name" className="sm:col-span-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Netflix, Verizon, Public Storage" autoFocus />
        </Field>
        <Field label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as SubKind)}>
            <option value="subscription">Subscription</option>
            <option value="bill">Recurring bill</option>
          </Select>
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        {!isCancelled && (
          <Field label="Status" className="sm:col-span-2">
            <Select value={status} onChange={(e) => setStatus(e.target.value as 'trial' | 'active')}>
              <option value="active">Active (paid)</option>
              <option value="trial">Free trial / promo</option>
            </Select>
          </Field>
        )}
      </div>

      {isTrial && (
        <div className="grid gap-3 rounded-lg border border-amber-900/60 bg-amber-950/20 p-3 sm:grid-cols-2">
          <Field label="Trial ends">
            <Input type="date" value={trialEnd} onChange={(e) => setTrialEnd(e.target.value)} />
          </Field>
          <div className="flex items-center justify-between gap-3 sm:pt-5">
            <div className="text-sm">
              <div className="font-medium">Auto-converts to paid</div>
              <div className="text-xs text-zinc-400">{autoConverts ? 'Charges the card when the trial ends' : 'Promo ends cleanly, no charge'}</div>
            </div>
            <Toggle checked={autoConverts} onChange={setAutoConverts} label="Auto-converts" />
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={isTrial ? 'Price after trial' : 'Base price'}>
          <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="9.99" />
        </Field>
        <Field label="Tax / fees">
          <Input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Billed">
          <Select value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </Select>
        </Field>
        {!isTrial && !isCancelled && (
          <Field label={autopay ? 'Next charge' : 'Next due'}>
            <Input type="date" value={nextCharge} onChange={(e) => setNextCharge(e.target.value)} />
          </Field>
        )}
      </div>

      {!isTrial && !isCancelled && (
        <div className="space-y-3 rounded-lg border border-zinc-800 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm">
              <div className="font-medium">{autopay ? 'AutoPay' : 'Manual payment'}</div>
              <div className="text-xs text-zinc-400">{autopay ? 'Charged automatically' : 'You must pay this yourself each cycle'}</div>
            </div>
            <Toggle checked={autopay} onChange={setAutopay} label="AutoPay" />
          </div>
          {!autopay && (
            <Field label="AutoPay discount available (per month)" hint="If the provider discounts AutoPay, enter the monthly savings to flag the opportunity.">
              <Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="e.g. 10.00" />
            </Field>
          )}
        </div>
      )}

      {isCancelled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cancelled on">
            <Input type="date" value={cancelledOn} onChange={(e) => setCancelledOn(e.target.value)} />
          </Field>
          <Field label="Access until">
            <Input type="date" value={accessEnd} onChange={(e) => setAccessEnd(e.target.value)} />
          </Field>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Billing platform">
          <Select value={platform} onChange={(e) => setPlatform(e.target.value as Platform)}>
            {PLATFORMS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cancel / manage URL">
          <Input type="url" value={manageUrl} onChange={(e) => setManageUrl(e.target.value)} placeholder="https://…" />
        </Field>

        <Field label="Account email / login">
          <Select value={accountSel} onChange={(e) => setAccountSel(e.target.value)}>
            <option value="">— none —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
            <option value="__new">＋ New email…</option>
          </Select>
          {accountSel === '__new' && <Input className="mt-2" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="you@example.com" />}
        </Field>
        <Field label="Card / payment method on file">
          <Select value={cardSel} onChange={(e) => setCardSel(e.target.value)}>
            <option value="">— none —</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.network} ••••{c.last4}
              </option>
            ))}
            <option value="__new">＋ New card…</option>
          </Select>
          {cardSel === '__new' && (
            <div className="mt-2 grid grid-cols-3 gap-2">
              <Select value={newNetwork} onChange={(e) => setNewNetwork(e.target.value as CardNetwork)} aria-label="Network">
                {CARD_NETWORKS.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </Select>
              <Input inputMode="numeric" maxLength={4} value={newLast4} onChange={(e) => setNewLast4(e.target.value.replace(/\D/g, ''))} placeholder="Last 4" aria-label="Last 4 digits" />
              <Input value={newExp} onChange={(e) => setNewExp(e.target.value)} placeholder="MM/YY" aria-label="Expiry" />
            </div>
          )}
        </Field>
      </div>

      <div className="space-y-2 rounded-lg border border-zinc-800 p-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium">Itemized lines <span className="text-xs font-normal text-zinc-500">(e.g. phone + watch + tablet)</span></div>
          <Button size="sm" onClick={() => setLines([...lines, { label: '', cost: '' }])}>
            ＋ Line
          </Button>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="flex gap-2">
            <Input value={l.label} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} placeholder="Line label" aria-label="Line label" />
            <Input className="w-28" inputMode="decimal" value={l.cost} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, cost: e.target.value } : x)))} placeholder="0.00" aria-label="Line cost" />
            <Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line">
              ✕
            </Button>
          </div>
        ))}
        {lines.length > 0 && (
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Lines total {fmtMoney(lineTotal)}</span>
            <button type="button" className="text-emerald-400 hover:underline" onClick={() => setCost(centsToInput(lineTotal))}>
              Use as base price
            </button>
          </div>
        )}
      </div>

      <Field label="Notes" hint="Multi-line is fine.">
        <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {error && <p role="alert" className="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={saving}>
          {editing ? 'Save changes' : 'Add'}
        </Button>
      </div>
    </form>
  )
}
