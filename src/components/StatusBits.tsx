import { useState } from 'react'
import { fmtBytes, useInstall, useOnline, useStorageStatus } from '../hooks/usePlatform'
import { Button, cx } from './ui'
import { Icon } from './icons'

/** Offline / storage indicator. */
export function StatusPill({ className }: { className?: string }) {
  const online = useOnline()
  const storage = useStorageStatus()
  const title = `${online ? 'Online' : 'Offline — everything still works'} · Storage ${
    storage.persisted ? 'persistent' : 'best-effort (not guaranteed)'
  } · ${fmtBytes(storage.usage)} used`
  return (
    <div title={title} className={cx('flex items-center gap-2 rounded-full bg-zinc-900 px-2.5 py-1 text-xs ring-1 ring-zinc-800', className)}>
      <span className={cx('flex items-center gap-1', online ? 'text-emerald-400' : 'text-amber-400')}>
        <Icon name={online ? 'wifi' : 'wifiOff'} size={14} />
        {online ? 'Online' : 'Offline'}
      </span>
      <span className="text-zinc-600">|</span>
      <span className={cx(storage.persisted ? 'text-zinc-300' : 'text-amber-300')}>
        {storage.persisted ? 'Stored on-device' : 'Back up often'}
      </span>
    </div>
  )
}

export function InstallButton({ className }: { className?: string }) {
  const { canPrompt, install, standalone } = useInstall()
  if (standalone || !canPrompt) return null
  return (
    <Button variant="primary" size="sm" className={className} onClick={() => void install()}>
      <Icon name="download" size={16} /> Install App
    </Button>
  )
}

/** iOS Safari has no install prompt API — show Add-to-Home-Screen instructions. */
export function IOSInstallBanner() {
  const { showIOSHint, iosSafari } = useInstall()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('ledger.iosBannerDismissed') === '1')
  if (!showIOSHint || dismissed) return null
  return (
    <div className="mb-4 rounded-xl border border-sky-800 bg-sky-950/60 p-3 text-sm text-sky-100">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-semibold">Install Ledger on your iPhone / iPad</div>
          {iosSafari ? (
            <ol className="mt-1 list-decimal pl-5 text-sky-200">
              <li>
                Tap the <b>Share</b> button <span aria-hidden>⎙</span> in Safari's toolbar.
              </li>
              <li>
                Choose <b>Add to Home Screen</b>, then <b>Add</b>.
              </li>
              <li>Open Ledger from your Home Screen (required for notifications on iOS).</li>
            </ol>
          ) : (
            <p className="mt-1 text-sky-200">Open this page in <b>Safari</b>, then use Share → Add to Home Screen. Other iOS browsers can't install web apps.</p>
          )}
        </div>
        <button
          className="rounded p-1 text-sky-300 hover:bg-sky-900"
          aria-label="Dismiss"
          onClick={() => {
            localStorage.setItem('ledger.iosBannerDismissed', '1')
            setDismissed(true)
          }}
        >
          ✕
        </button>
      </div>
    </div>
  )
}
