import { useRef, useState, type ReactNode } from 'react'
import { CloudSyncSection } from '../components/CloudSync'
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Toggle } from '../components/ui'
import { db } from '../db/db'
import { seedSample } from '../db/seed'
import { useSetting } from '../hooks/useData'
import { fmtBytes, isIOS, useInstall, useOnline, useStorageStatus } from '../hooks/usePlatform'
import { buildBackup, downloadText, restoreBackup, validateBackup, wipeAll, type RestoreMode } from '../lib/backup'
import { importSubscriptionsCsv, importTransactionsCsv, subscriptionsToCsv, transactionsToCsv, type CsvImportResult } from '../lib/csv'
import { checkRemindersNow, permission, requestPermission, sendTestNotification } from '../lib/notify'
import { warmOcr } from '../lib/ocr'
import { DEFAULT_NOTIFY_HOUR } from '../lib/reminderRunner'
import { DEFAULT_VISION, type VisionConfig } from '../lib/vision'
import type { BackupFile } from '../db/types'

function Section({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <Card className="mb-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {desc && <p className="mt-1 text-sm text-zinc-400">{desc}</p>}
      <div className="mt-4 space-y-3">{children}</div>
    </Card>
  )
}

const stamp = () => new Date().toISOString().slice(0, 10)

export default function Settings() {
  const { canPrompt, install, standalone, showIOSHint } = useInstall()
  const online = useOnline()
  const storage = useStorageStatus()
  const [perm, setPerm] = useState(permission())
  const [notifyHour, setNotifyHour] = useSetting<number>('notifyHour', DEFAULT_NOTIFY_HOUR)
  const [vision, setVision] = useSetting<VisionConfig>('vision', DEFAULT_VISION)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [pending, setPending] = useState<{ file: BackupFile; mode: RestoreMode } | null>(null)
  const [ocrState, setOcrState] = useState<string>()
  const jsonRef = useRef<HTMLInputElement>(null)
  const subsCsvRef = useRef<HTMLInputElement>(null)
  const txCsvRef = useRef<HTMLInputElement>(null)

  const ok = (text: string) => setMsg({ tone: 'ok', text })
  const err = (text: string) => setMsg({ tone: 'err', text })

  const csvSummary = (kind: string, r: CsvImportResult) =>
    ok(`Imported ${r.added} ${kind}${r.skipped ? `, skipped ${r.skipped}` : ''}.${r.errors.length ? ' ' + r.errors.slice(0, 3).join(' · ') : ''}`)

  async function readFile(f: File | undefined): Promise<string | null> {
    if (!f) return null
    if (f.size > 25 * 1024 * 1024) {
      err('That file is too large to be a Ledger export.')
      return null
    }
    return f.text()
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Backup, optional cloud sync, notifications and app install. Settings are local to this device." />
      {msg && (
        <p role="status" className={`mb-4 rounded-lg px-3 py-2 text-sm ${msg.tone === 'ok' ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300'}`}>
          {msg.text}
        </p>
      )}

      <Section title="Install app" desc="Install Ledger for a full-screen, offline-ready app icon.">
        {standalone ? (
          <Badge tone="emerald">Installed — running as an app</Badge>
        ) : canPrompt ? (
          <Button variant="primary" onClick={() => void install()}>Install App</Button>
        ) : showIOSHint ? (
          <p className="text-sm text-zinc-300">On iPhone/iPad: tap <b>Share</b> → <b>Add to Home Screen</b> in Safari.</p>
        ) : (
          <p className="text-sm text-zinc-400">
            {isIOS() ? 'Open in Safari to install.' : 'Your browser has not offered an install prompt yet. Use the browser menu → “Install Ledger” / “Add to Home screen”. (Requires HTTPS or localhost.)'}
          </p>
        )}
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge tone={online ? 'emerald' : 'amber'}>{online ? 'Online' : 'Offline'}</Badge>
          <Badge tone={'serviceWorker' in navigator ? 'emerald' : 'red'}>{'serviceWorker' in navigator ? 'Offline cache supported' : 'No service worker'}</Badge>
        </div>
      </Section>

      <Section
        title="1-day-before reminders"
        desc="Trial ends, renewals and manual bills notify you exactly one day before they're due — never earlier, never after. The Today/Tomorrow banner in the app is always on."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={perm === 'granted' ? 'emerald' : perm === 'denied' ? 'red' : 'amber'}>
            Notifications: {perm}
          </Badge>
          {perm !== 'granted' && perm !== 'unsupported' && perm !== 'denied' && (
            <Button variant="primary" onClick={async () => setPerm(await requestPermission())}>Enable notifications</Button>
          )}
          {perm === 'denied' && <span className="text-xs text-zinc-400">Blocked — re-enable in your browser's site settings.</span>}
          {perm === 'granted' && <Button onClick={() => void sendTestNotification()}>Send test</Button>}
          {perm === 'granted' && (
            <Button
              onClick={async () => {
                const n = await checkRemindersNow()
                ok(n ? `Sent ${n} reminder${n > 1 ? 's' : ''}.` : 'Nothing is due tomorrow (or already notified).')
              }}
            >
              Check now
            </Button>
          )}
        </div>
        <Field label="Notify at (on the day before)" hint="Reminders fire from this hour onward on the day before the due date.">
          <Select className="max-w-40" value={notifyHour} onChange={(e) => void setNotifyHour(+e.target.value)}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>{`${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`}</option>
            ))}
          </Select>
        </Field>
        <p className="text-xs text-zinc-500">
          Browsers can't wake an app at an exact time without a server. Ledger checks when you open it, when it returns to the foreground, hourly while open, and (installed Chrome/Edge/Android) via periodic background sync. iOS only supports notifications for apps added to the Home Screen and doesn't show action buttons.
        </p>
      </Section>

      <Section title="Backup & restore" desc="Your data only exists on this device. Export a backup regularly — or to move to a new phone/computer.">
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={async () => { downloadText(`ledger-backup-${stamp()}.json`, JSON.stringify(await buildBackup(), null, 2), 'application/json'); ok('Backup downloaded.') }}>
            Export JSON backup
          </Button>
          <Button onClick={async () => { downloadText(`ledger-subscriptions-${stamp()}.csv`, subscriptionsToCsv(await db.subscriptions.toArray(), await db.accounts.toArray(), await db.payment_methods.toArray()), 'text/csv'); ok('Subscriptions CSV downloaded.') }}>
            Subscriptions CSV
          </Button>
          <Button onClick={async () => { downloadText(`ledger-transactions-${stamp()}.csv`, transactionsToCsv(await db.transactions.toArray(), await db.subscriptions.toArray()), 'text/csv'); ok('Transactions CSV downloaded.') }}>
            Transactions CSV
          </Button>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-zinc-800 pt-3">
          <input ref={jsonRef} type="file" accept="application/json,.json" className="hidden" onChange={async (e) => {
            const text = await readFile(e.target.files?.[0]); e.target.value = ''
            if (text === null) return
            try { setPending({ file: validateBackup(JSON.parse(text)), mode: 'merge' }) } catch (x) { err(x instanceof Error ? x.message : 'Could not read that file.') }
          }} />
          <input ref={subsCsvRef} type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => {
            const text = await readFile(e.target.files?.[0]); e.target.value = ''
            if (text !== null) try { csvSummary('subscriptions', await importSubscriptionsCsv(text)) } catch (x) { err(String(x)) }
          }} />
          <input ref={txCsvRef} type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => {
            const text = await readFile(e.target.files?.[0]); e.target.value = ''
            if (text !== null) try { csvSummary('transactions', await importTransactionsCsv(text)) } catch (x) { err(String(x)) }
          }} />
          <Button onClick={() => jsonRef.current?.click()}>Restore from JSON…</Button>
          <Button onClick={() => subsCsvRef.current?.click()}>Import subscriptions CSV…</Button>
          <Button onClick={() => txCsvRef.current?.click()}>Import transactions CSV…</Button>
        </div>
        <p className="text-xs text-zinc-500">CSV imports add rows (they don't replace). JSON backups never include your vision API key or cloud-sync token/passphrase.</p>
      </Section>

      <Section
        title="Cloud sync (optional)"
        desc="Keep several devices in step through your own Cloudflare Worker + R2 bucket — no Ledger server, no account. Off until you set it up; nothing leaves this device while it is off."
      >
        <CloudSyncSection />
      </Section>

      <Section title="Storage" desc="Ledger asks the browser to keep this data permanently, but clearing site data or uninstalling can still erase it.">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={storage.persisted ? 'emerald' : 'amber'}>{storage.persisted ? 'Persistent storage granted' : 'Best-effort storage'}</Badge>
          <span className="text-zinc-400">{fmtBytes(storage.usage)} used{storage.quota ? ` of ${fmtBytes(storage.quota)}` : ''}</span>
          {!storage.persisted && storage.supported && <Button size="sm" onClick={() => void storage.requestPersist()}>Request persistence</Button>}
        </div>
      </Section>

      <Section title="Offline screenshot reading" desc="The OCR engine (~14 MB, self-hosted) downloads the first time you read a screenshot. Prepare it now to use it offline.">
        <div className="flex items-center gap-3">
          <Button
            disabled={ocrState === 'Downloading…'}
            onClick={async () => {
              setOcrState('Downloading…')
              try { await warmOcr(); setOcrState('Ready for offline use ✓') } catch (x) { setOcrState(`Failed: ${x instanceof Error ? x.message : x}`) }
            }}
          >
            Prepare OCR for offline
          </Button>
          {ocrState && <span className="text-sm text-zinc-400">{ocrState}</span>}
        </div>
      </Section>

      <Section title="Vision API (optional, bring your own key)" desc="Alternative to on-device OCR for tricky screenshots. When enabled, screenshots you choose to read with it are sent to the provider below.">
        <div className="flex items-center justify-between">
          <span className="text-sm">Enable vision extraction</span>
          <Toggle checked={vision.enabled} onChange={(v) => void setVision({ ...vision, enabled: v })} label="Enable vision API" />
        </div>
        {vision.enabled && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="API base URL (OpenAI-compatible)"><Input value={vision.baseUrl} onChange={(e) => void setVision({ ...vision, baseUrl: e.target.value })} /></Field>
            <Field label="Model"><Input value={vision.model} onChange={(e) => void setVision({ ...vision, model: e.target.value })} /></Field>
            <Field label="API key" className="sm:col-span-2" hint="Stored only in this browser's IndexedDB. Never included in backups.">
              <Input type="password" autoComplete="off" value={vision.apiKey} onChange={(e) => void setVision({ ...vision, apiKey: e.target.value })} placeholder="sk-…" />
            </Field>
          </div>
        )}
      </Section>

      <Section title="Data">
        <div className="flex flex-wrap gap-2">
          <Button onClick={async () => { if ((await db.subscriptions.count()) && !confirm('Add sample data alongside your existing data?')) return; await seedSample(); ok('Sample data added.') }}>Load sample data</Button>
          <Button variant="danger" onClick={async () => { if (confirm('Delete ALL Ledger data on this device? This cannot be undone. Export a backup first. (If cloud sync is on, the deletion spreads to your other devices.)')) { await wipeAll(); ok('All data deleted.') } }}>Delete all data</Button>
        </div>
      </Section>

      <p className="pb-4 text-center text-xs text-zinc-600">Ledger 1.0 · local-first · no accounts · optional sync through your own Cloudflare Worker</p>

      <Modal open={!!pending} onClose={() => setPending(null)} title="Restore backup">
        {pending && (
          <div className="space-y-4">
            <p className="text-sm text-zinc-300">
              Backup from {new Date(pending.file.exportedAt).toLocaleString()} contains {pending.file.data.subscriptions.length} subscriptions, {pending.file.data.payment_methods.length} cards,{' '}
              {pending.file.data.accounts.length} emails, {pending.file.data.transactions.length} ledger entries and {pending.file.data.alerts.length} alerts.
            </p>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" checked={pending.mode === 'merge'} onChange={() => setPending({ ...pending, mode: 'merge' })} />
              <span><b>Merge</b> — newest edit wins per item, items only on this device are kept (safe for moving between devices).</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" checked={pending.mode === 'replace'} onChange={() => setPending({ ...pending, mode: 'replace' })} />
              <span><b className="text-red-300">Replace</b> — erase current data and use only this backup (with cloud sync on, other devices follow).</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setPending(null)}>Cancel</Button>
              <Button
                variant={pending.mode === 'replace' ? 'danger' : 'primary'}
                onClick={async () => {
                  try { const r = await restoreBackup(pending.file, pending.mode); ok(`Restored ${r.subscriptions} subscriptions, ${r.payment_methods} cards, ${r.transactions} ledger entries.`) } catch (x) { err(x instanceof Error ? x.message : 'Restore failed.') }
                  setPending(null)
                }}
              >
                {pending.mode === 'replace' ? 'Replace all data' : 'Merge backup'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}
