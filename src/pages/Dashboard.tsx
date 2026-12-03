import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { TransactionFormModal } from '../components/TransactionForm'
import { Badge, Button, Card, cx, EmptyState, PageHeader, Stat, Toggle } from '../components/ui'
import { useSubs, useTransactions } from '../hooks/useData'
import { seedSample } from '../db/seed'
import { currentMonthKey, fmtDate, monthLabel } from '../lib/dates'
import { monthlyCashflow, monthlyCents, simulateSavings, summarizeBurn } from '../lib/finance'
import { fmtMoney, fmtMoneyShort } from '../lib/money'

export default function Dashboard() {
  const subs = useSubs()
  const txns = useTransactions()
  const [off, setOff] = useState<Set<string>>(new Set())
  const [txModal, setTxModal] = useState<'income' | 'expense' | null>(null)
  const month = currentMonthKey()

  const burn = useMemo(() => summarizeBurn(subs ?? []), [subs])
  const flow = useMemo(() => monthlyCashflow(txns ?? [], subs ?? [], month), [txns, subs, month])
  const sim = useMemo(() => simulateSavings(subs ?? [], off), [subs, off])

  if (!subs || !txns) return null
  if (!subs.length && !txns.length) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <EmptyState
          title="Welcome to Ledger"
          body="Everything you add stays on this device. Start by adding a subscription, importing a receipt screenshot, or load sample data to explore."
          action={
            <>
              <Link to="/import" className="rounded-lg bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">
                Import a receipt
              </Link>
              <Link to="/active" className="rounded-lg bg-zinc-800 px-3.5 py-2 text-sm ring-1 ring-zinc-700 hover:bg-zinc-700">
                Add manually
              </Link>
              <Button onClick={() => void seedSample()}>Load sample data</Button>
            </>
          }
        />
      </>
    )
  }

  const simulable = subs
    .filter((s) => s.status === 'active' || s.status === 'trial')
    .sort((a, b) => Number(a.status === 'trial') - Number(b.status === 'trial') || monthlyCents(b) - monthlyCents(a))
  const maxCat = Math.max(1, ...burn.byCategory.map((c) => c.monthlyCents))
  const projectedAfter = burn.projectedMonthlyCents - sim.monthlyCents

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${monthLabel(month)} · all data stays on this device`} />

      {/* Burn rate */}
      <section className="grid gap-3 sm:grid-cols-3" aria-label="Monthly burn">
        <Card>
          <Stat label="Currently billed" value={`${fmtMoneyShort(burn.billedMonthlyCents)}/mo`} hint={`${fmtMoneyShort(burn.billedMonthlyCents * 12)} per year`} tone="emerald" />
        </Card>
        <Card className="border-amber-900/60">
          <Stat
            label="Upcoming trial conversions"
            value={`+${fmtMoneyShort(burn.trialConversionMonthlyCents)}/mo`}
            hint={burn.convertingTrials.length ? `${burn.convertingTrials.length} trial${burn.convertingTrials.length > 1 ? 's' : ''} will charge unless cancelled` : 'No auto-converting trials'}
            tone={burn.trialConversionMonthlyCents ? 'amber' : 'zinc'}
          />
        </Card>
        <Card>
          <Stat label="If you cancel nothing" value={`${fmtMoneyShort(burn.projectedMonthlyCents)}/mo`} hint={`${fmtMoneyShort(burn.projectedMonthlyCents * 12)} per year`} />
        </Card>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* Category breakdown */}
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-200">Currently billed, by category</h2>
          {burn.byCategory.length === 0 && <p className="text-sm text-zinc-400">No active recurring costs yet.</p>}
          <ul className="space-y-3">
            {burn.byCategory.map((c) => (
              <li key={c.category}>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-medium text-zinc-100">{c.category}</span>
                  <span className="tabular-nums text-zinc-200">{fmtMoney(c.monthlyCents)}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-800">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(c.monthlyCents / maxCat) * 100}%` }} />
                </div>
                <div className="mt-1 text-xs text-zinc-500">
                  {c.items.map((s) => s.name).join(' · ')}
                </div>
              </li>
            ))}
          </ul>
          {burn.convertingTrials.length > 0 && (
            <div className="mt-4 rounded-lg border border-amber-900/60 bg-amber-950/20 p-3">
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium text-amber-200">Upcoming trial conversions</span>
                <span className="tabular-nums text-amber-200">+{fmtMoney(burn.trialConversionMonthlyCents)}</span>
              </div>
              <ul className="mt-1 space-y-0.5 text-xs text-amber-100/80">
                {burn.convertingTrials.map((t) => (
                  <li key={t.id} className="flex justify-between">
                    <span>
                      {t.name} · cancel before {fmtDate(t.trialEndDate)}
                    </span>
                    <span className="tabular-nums">{fmtMoney(monthlyCents(t))}/mo</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {burn.manualCount > 0 && (
            <p className="mt-3 text-xs text-zinc-400">
              <Badge tone="amber">{burn.manualCount} manual</Badge> bills aren't on AutoPay
              {burn.autopayDiscountMonthlyCents > 0 && (
                <>
                  {' '}— enrolling could save <b className="text-violet-300">{fmtMoney(burn.autopayDiscountMonthlyCents)}/mo</b>
                </>
              )}
              .
            </p>
          )}
        </Card>

        {/* Cashflow */}
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-200">Cashflow · {monthLabel(month)}</h2>
            <div className="flex gap-1.5">
              <Button size="sm" onClick={() => setTxModal('income')}>＋ Income</Button>
              <Button size="sm" onClick={() => setTxModal('expense')}>＋ Expense</Button>
            </div>
          </div>
          <dl className="space-y-2 text-sm">
            <Row label="Income" value={fmtMoney(flow.incomeCents)} tone="text-emerald-400" />
            <Row label="− Fixed recurring commitments" value={fmtMoney(flow.fixedCents)} />
            <div className="border-t border-zinc-800" />
            <Row label="Discretionary budget" value={fmtMoney(flow.discretionaryCents)} bold tone={flow.discretionaryCents < 0 ? 'text-red-400' : undefined} />
            <Row label="− One-off expenses" value={fmtMoney(flow.oneOffCents)} />
            <div className="border-t border-zinc-800" />
            <Row label="Net cashflow / remaining" value={fmtMoney(flow.netCents)} bold tone={flow.netCents < 0 ? 'text-red-400' : 'text-emerald-400'} />
          </dl>
          {flow.discretionaryCents > 0 && (
            <div className="mt-3">
              <div className="h-2 overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuenow={Math.round(Math.min(flow.spentRatio, 1) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Discretionary budget spent">
                <div className={cx('h-full rounded-full', flow.spentRatio > 1 ? 'bg-red-500' : flow.spentRatio > 0.8 ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${Math.min(flow.spentRatio, 1) * 100}%` }} />
              </div>
              <div className="mt-1 text-xs text-zinc-400">{Math.round(flow.spentRatio * 100)}% of discretionary budget spent</div>
            </div>
          )}
          {flow.incomeCents === 0 && <p className="mt-3 text-xs text-amber-300">Add your monthly income (mark it “repeats every month”) to see your discretionary budget.</p>}
        </Card>
      </div>

      {/* What-if */}
      <Card className="mt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-200">What-If savings simulator</h2>
            <p className="text-xs text-zinc-400">Switch an item off to preview how your burn rate drops. Nothing is changed or saved.</p>
          </div>
          {off.size > 0 && <Button size="sm" variant="ghost" onClick={() => setOff(new Set())}>Reset</Button>}
        </div>

        <div className="mt-3 grid grid-cols-3 gap-3 rounded-lg bg-zinc-950/60 p-3" aria-live="polite">
          <Stat label="New monthly burn" value={fmtMoneyShort(projectedAfter)} hint={`was ${fmtMoneyShort(burn.projectedMonthlyCents)}`} />
          <Stat label="Saves / month" value={`−${fmtMoneyShort(sim.monthlyCents)}`} tone={sim.monthlyCents ? 'emerald' : 'zinc'} />
          <Stat label="Saves / year" value={`−${fmtMoneyShort(sim.annualCents)}`} tone={sim.annualCents ? 'emerald' : 'zinc'} />
        </div>

        <ul className="mt-3 divide-y divide-zinc-800">
          {simulable.map((s) => {
            const isOff = off.has(s.id)
            const promo = s.status === 'trial' && !s.autoConverts
            return (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                <div className={cx('min-w-0', isOff && 'opacity-50')}>
                  <div className={cx('truncate text-sm font-medium', isOff && 'line-through')}>{s.name}</div>
                  <div className="text-xs text-zinc-400">
                    {s.status === 'trial' ? (promo ? 'Free promo · no charge' : `Trial → ${fmtMoney(monthlyCents(s))}/mo after ${fmtDate(s.trialEndDate)}`) : `${fmtMoney(monthlyCents(s))}/mo · ${s.category}`}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {s.status === 'trial' && <Badge tone="amber">trial</Badge>}
                  <Toggle
                    checked={!isOff}
                    label={`Keep ${s.name}`}
                    onChange={(keep) =>
                      setOff((prev) => {
                        const n = new Set(prev)
                        if (keep) n.delete(s.id)
                        else n.add(s.id)
                        return n
                      })
                    }
                  />
                </div>
              </li>
            )
          })}
        </ul>
      </Card>

      <TransactionFormModal open={!!txModal} onClose={() => setTxModal(null)} defaultType={txModal ?? 'expense'} />
    </>
  )
}

function Row({ label, value, tone, bold }: { label: string; value: string; tone?: string; bold?: boolean }) {
  return (
    <div className="flex items-baseline justify-between">
      <dt className={cx('text-zinc-300', bold && 'font-semibold text-zinc-100')}>{label}</dt>
      <dd className={cx('tabular-nums', bold ? 'text-lg font-bold' : 'font-medium', tone ?? 'text-zinc-100')}>{value}</dd>
    </div>
  )
}
