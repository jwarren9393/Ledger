import { lazy, Suspense, useEffect } from 'react'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { startReminderScheduler } from './lib/notify'
import { useAutoSync } from './sync/useAutoSync'
import Dashboard from './pages/Dashboard'
import Trials from './pages/Trials'
import Active from './pages/Active'
import Cancelled from './pages/Cancelled'
import Payments from './pages/Payments'
import Ledger from './pages/Ledger'
import Alerts from './pages/Alerts'
import More from './pages/More'

// Heavier / rarely used pages are code-split (Import pulls in the OCR wrapper, Settings the CSV tooling).
const Import = lazy(() => import('./pages/Import'))
const Settings = lazy(() => import('./pages/Settings'))

export default function App() {
  useEffect(() => startReminderScheduler(), [])
  useAutoSync() // no-op until Cloud Sync is configured and switched on in Settings
  return (
    <HashRouter>
      <Suspense fallback={<div className="p-6 text-sm text-zinc-500">Loading…</div>}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="trials" element={<Trials />} />
            <Route path="active" element={<Active />} />
            <Route path="cancelled" element={<Cancelled />} />
            <Route path="payments" element={<Payments />} />
            <Route path="ledger" element={<Ledger />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="import" element={<Import />} />
            <Route path="settings" element={<Settings />} />
            <Route path="more" element={<More />} />
            <Route path="*" element={<Dashboard />} />
          </Route>
        </Routes>
      </Suspense>
    </HashRouter>
  )
}
