import { useMemo, useState } from 'react'
import { TransactionFormModal } from '../components/TransactionForm'
import { Badge, Button, Card, EmptyState, PageHeader, Stat } from '../components/ui'
import { deleteRecord } from '../db/db'
import type { Transaction } from '../db/types'
import { useSubs, useTransactions } from '../hooks/useData'
import { currentMonthKey, fmtDate, monthKey, monthLabel, shiftMonth } from '../lib/dates'
import { monthlyCashflow } from '../lib/finance'
import { fmtMoney } from '../lib/money'

export default function Ledger() {
  const txns = useTransactions()
  const subs = useSubs()
  const [month, setMonth] = useState(currentMonthKey())
  const [modal, setModal] = useState<{ editing?: Transaction; type: 'income' | 'expense' } | null>(null)

  const flow = useMemo(() => monthlyCashflow(txns ?? [], subs ?? [], month), [txns, subs, month])
  const entries = useMemo(() => {
    const all = txns ?? []
    const inMonth = all.filter((t) => monthKey(t.date) === month)
    // recurring income that started in an earlier month still counts here
    const carried = all.filter((t) => t.type === 'income' && t.recurring && monthKey(t.date) < month)
    return {
      inMonth: inMonth.sort((a, b) => b.date.localeCompare(a.date)),
      carried,
      billPayments: inMonth.filter((t) => t.type === 'bill_payment').reduce((n, t) => n + t.amountCents, 0),
    }
  }, [txns, month])

  if (!txns || !subs) return null

  return (
    <>
      <PageHeader
        title="Ledger"
        subtitle="Income, one-off expenses and bill payments in one place."
        actions={
          <>
            <Button onClick={() => setModal({ type: 'income' })}>＋ Income</Button>
            <Button variant="primary" onClick={() => setModal({ type: 'expense' })}>＋ Expense</Button>
          </>
        }
      />
      <div className="mb-4 flex items-center gap-2">
        <Button size="sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</Button>
        <div className="min-w-36 text-center text-sm font-semibold">{monthLabel(month)}</div>
        <Button size="sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</Button>
        {month !== currentMonthKey() && <Button size="sm" variant="ghost" onClick={() => setMonth(currentMonthKey())}>This month</Button>}
      </div>

      <Card className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Income" value={fmtMoney(flow.incomeCents)} tone="emerald" />
        <Stat label="Fixed bills" value={fmtMoney(flow.fixedCents)} hint="recurring commitments" />
        <Stat label="One-off spend" value={fmtMoney(flow.oneOffCents)} />
        <Stat label="Net" value={fmtMoney(flow.netCents)} tone={flow.netCents < 0 ? 'red' : 'emerald'} hint={`discretionary ${fmtMoney(flow.discretionaryCents)}`} />
      </Card>

      {entries.inMonth.length + entries.carried.length === 0 ? (
        <EmptyState title="No entries this month" body="Log income and one-off expenses. Bill payments appear here when you tap Mark Paid." />
      ) : (
        <ul className="divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800">
          {entries.carried.map((t) => (
            <Row key={`c-${t.id}`} t={t} carried onEdit={() => setModal({ editing: t, type: 'income' })} />
          ))}
          {entries.inMonth.map((t) => (
            <Row key={t.id} t={t} onEdit={() => setModal({ editing: t, type: t.type === 'income' ? 'income' : 'expense' })} />
          ))}
        </ul>
      )}
      {entries.billPayments > 0 && (
        <p className="mt-3 text-xs text-zinc-500">Bill payments ({fmtMoney(entries.billPayments)}) are history only — they're already counted in fixed bills, so they don't reduce your budget twice.</p>
      )}

      <TransactionFormModal open={!!modal} onClose={() => setModal(null)} editing={modal?.editing} defaultType={modal?.type} />
    </>
  )
}

function Row({ t, carried, onEdit }: { t: Transaction; carried?: boolean; onEdit: () => void }) {
  const income = t.type === 'income'
  return (
    <li className="flex items-center justify-between gap-3 bg-zinc-900/40 px-3 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{t.description}</span>
          {t.recurring && <Badge tone="sky">monthly</Badge>}
          {t.type === 'bill_payment' && <Badge tone="violet">bill paid</Badge>}
        </div>
        <div className="text-xs text-zinc-500">
          {carried ? `since ${fmtDate(t.date)}` : fmtDate(t.date)}
          {t.category ? ` · ${t.category}` : ''}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className={`tabular-nums text-sm font-semibold ${income ? 'text-emerald-400' : t.type === 'bill_payment' ? 'text-zinc-400' : 'text-zinc-100'}`}>
          {income ? '+' : '−'}{fmtMoney(t.amountCents)}
        </span>
        <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${t.description}`}>Edit</Button>
        <Button size="sm" variant="ghost" className="text-red-300" onClick={() => confirm(`Delete "${t.description}"?`) && void deleteRecord('transactions', t.id)} aria-label={`Delete ${t.description}`}>✕</Button>
      </div>
    </li>
  )
}
