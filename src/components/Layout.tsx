import { NavLink, Outlet } from 'react-router-dom'
import { cx } from './ui'
import { Icon, type IconName } from './icons'
import { InstallButton, IOSInstallBanner, StatusPill } from './StatusBits'
import { TodayBanner } from './TodayBanner'

interface Item {
  to: string
  label: string
  icon: IconName
}

export const NAV: Item[] = [
  { to: '/', label: 'Dashboard', icon: 'home' },
  { to: '/trials', label: 'Active Trials', icon: 'timer' },
  { to: '/active', label: 'Subscriptions & Bills', icon: 'repeat' },
  { to: '/cancelled', label: 'Cancelled', icon: 'archive' },
  { to: '/payments', label: 'Cards & Accounts', icon: 'card' },
  { to: '/ledger', label: 'Ledger', icon: 'book' },
  { to: '/alerts', label: 'Decline Alerts', icon: 'bell' },
  { to: '/import', label: 'Import Receipt', icon: 'scan' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
]

const TABS: Item[] = [
  { to: '/', label: 'Home', icon: 'home' },
  { to: '/trials', label: 'Trials', icon: 'timer' },
  { to: '/active', label: 'Active', icon: 'repeat' },
  { to: '/payments', label: 'Cards', icon: 'card' },
  { to: '/more', label: 'More', icon: 'more' },
]

export function Layout() {
  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 p-4 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <img src="/favicon.svg" alt="" className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">Ledger</span>
        </div>
        <nav className="flex flex-1 flex-col gap-1" aria-label="Primary">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                cx(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                  isActive ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100',
                )
              }
            >
              <Icon name={n.icon} size={18} />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-2">
          <InstallButton className="w-full" />
          <StatusPill />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="pt-safe sticky top-0 z-30 flex items-center justify-between border-b border-zinc-800 bg-zinc-950/95 px-4 py-2 backdrop-blur md:hidden">
          <div className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            <span className="font-bold tracking-tight">Ledger</span>
          </div>
          <div className="flex items-center gap-2">
            <InstallButton />
            <StatusPill />
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10">
          <IOSInstallBanner />
          <TodayBanner />
          <Outlet />
        </main>

        {/* Mobile bottom tabs */}
        <nav
          className="pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur md:hidden"
          aria-label="Primary"
        >
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === '/'}
              className={({ isActive }) =>
                cx('flex flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-emerald-400' : 'text-zinc-400')
              }
            >
              <Icon name={t.icon} />
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  )
}
