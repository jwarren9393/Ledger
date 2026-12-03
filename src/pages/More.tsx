import { Link } from 'react-router-dom'
import { NAV } from '../components/Layout'
import { Icon } from '../components/icons'
import { PageHeader } from '../components/ui'

const HIDE = new Set(['/', '/trials', '/active', '/payments'])

export default function More() {
  return (
    <>
      <PageHeader title="More" />
      <ul className="divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800">
        {NAV.filter((n) => !HIDE.has(n.to)).map((n) => (
          <li key={n.to}>
            <Link to={n.to} className="flex items-center gap-3 bg-zinc-900/50 px-4 py-3.5 text-sm hover:bg-zinc-900">
              <Icon name={n.icon} /> {n.label}
              <span className="ml-auto text-zinc-600">›</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
