import { useState } from 'react'
import { db } from '../db/db'
import type { Transaction, TransactionType } from '../db/types'
import { uid } from '../lib/actions'
import { isValidISO, todayISO } from '../lib/dates'
import { centsToInput, parseMoney } from '../lib/money'
import { Button, Field, Input, Modal, Select, Toggle } from './ui'

export const EXPENSE_CATEGORIES = ['Food', 'Transport', 'Shopping', 'Health', 'Fun', 'Travel', 'Other']

export function TransactionFormModal({
  open,
  onClose,
  editing,
  defaultType = 'expense',
}: {
  open: boolean
  onClose: () => void
  editing?: Transaction | null
  defaultType?: 'income' | 'expense'
}) {
  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit entry' : defaultType === 'income' ? 'Add income' : 'Add expense'}>
      {open && <Form key={editing?.id ?? defaultType} editing={editing ?? undefined} defaultType={defaultType} onClose={onClose} />}
    </Modal>
  )
}

function Form({ editing, defaultType, onClose }: { editing?: Transaction; defaultType: 'income' | 'expense'; onClose: () => void }) {
  const [type, setType] = useState<TransactionType>(editing?.type ?? defaultType)
  const [description, setDescription] = useState(editing?.description ?? '')
  const [amount, setAmount] = useState(centsToInput(editing?.amountCents))
  const [date, setDate] = useState(editing?.date ?? todayISO())
  const [category, setCategory] = useState(editing?.category ?? '')
  const [recurring, setRecurring] = useState(editing?.recurring ?? false)
  const [error, setError] = useState<string>()

  async function save() {
    const cents = parseMoney(amount)
    if (!description.trim()) return setError('Add a short description.')
    if (cents === undefined || cents <= 0) return setError('Enter an amount greater than 0.')
    if (!isValidISO(date)) return setError('Pick a valid date.')
    await db.transactions.put({
      ...(editing ?? { id: uid(), createdAt: Date.now() }),
      updatedAt: Date.now(),
      type,
      description: description.trim(),
      amountCents: cents,
      date,
      category: category.trim() || undefined,
      recurring: type === 'income' && recurring ? true : undefined,
    })
    onClose()
  }

  const locked = editing?.type === 'bill_payment'
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {!locked && (
        <Field label="Type">
          <Select value={type} onChange={(e) => setType(e.target.value as TransactionType)}>
            <option value="expense">One-off expense</option>
            <option value="income">Income</option>
          </Select>
        </Field>
      )}
      <Field label="Description">
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={type === 'income' ? 'Paycheck' : 'Groceries'} autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
        </Field>
        <Field label={type === 'income' && recurring ? 'Starting' : 'Date'}>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="Category (optional)">
        <Input list="tx-cats" value={category} onChange={(e) => setCategory(e.target.value)} />
        <datalist id="tx-cats">
          {(type === 'income' ? ['Salary', 'Freelance', 'Other'] : EXPENSE_CATEGORIES).map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>
      {type === 'income' && (
        <div className="flex items-center justify-between rounded-lg border border-zinc-800 p-3">
          <div className="text-sm">
            <div className="font-medium">Repeats every month</div>
            <div className="text-xs text-zinc-400">Counts toward every month from the start date onward</div>
          </div>
          <Toggle checked={recurring} onChange={setRecurring} label="Recurring income" />
        </div>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </div>
    </form>
  )
}
