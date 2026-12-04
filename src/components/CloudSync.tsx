import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { db } from '../db/db'
import { fmtBytes } from '../hooks/usePlatform'
import { isSyncReady, normalizeWorkerUrl, type SyncConfig } from '../sync/config'
import { forgetSyncConfig, loadSyncConfig, saveSyncConfig } from '../sync/configStore'
import { createHttpTransport } from '../sync/httpTransport'
import { describeSyncError, syncNow, useSyncRunning } from '../sync/syncService'
import { Badge, Button, Field, Input, Toggle } from './ui'

type Notice = { tone: 'ok' | 'err'; text: string } | null

/** Body of Settings → Cloud sync. Dormant (nothing contacted) until a Worker address + token are saved AND the switch is on. */
export function CloudSyncSection() {
  const config: SyncConfig | undefined = useLiveQuery(() => loadSyncConfig(db), [])
  const running = useSyncRunning()

  // Drafts are what's in the text boxes; they are saved when you press a button (or flip the switch).
  const [workerUrl, setWorkerUrl] = useState('')
  const [token, setToken] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [testing, setTesting] = useState(false)
  const [confirmForget, setConfirmForget] = useState(false)

  useEffect(() => {
    if (config && !loaded) {
      setWorkerUrl(config.workerUrl)
      setToken(config.token)
      setPassphrase(config.passphrase)
      setLoaded(true)
    }
  }, [config, loaded])

  if (!config) return null

  /** Validate the drafts and store them. Returns the cleaned address, or null (with a message shown). */
  async function persist(patch: Partial<SyncConfig> = {}): Promise<string | null> {
    const url = normalizeWorkerUrl(workerUrl)
    if (!url.ok) {
      setNotice({ tone: 'err', text: url.message })
      return null
    }
    if (!token.trim()) {
      setNotice({ tone: 'err', text: 'Enter the sync token (the SYNC_TOKEN you set on the Worker).' })
      return null
    }
    await saveSyncConfig(db, { workerUrl: url.url, token: token.trim(), passphrase, ...patch })
    setWorkerUrl(url.url)
    return url.url
  }

  async function test() {
    setNotice(null)
    const url = await persist()
    if (!url) return
    setTesting(true)
    try {
      const r = await createHttpTransport(url, token.trim()).ping()
      setNotice({ tone: 'ok', text: r.hasData ? `Connected. The cloud already holds data (${fmtBytes(r.size ?? 0)}).` : 'Connected. The cloud is empty — the first sync will upload this device’s data.' })
    } catch (e) {
      setNotice({ tone: 'err', text: describeSyncError(e) })
    } finally {
      setTesting(false)
    }
  }

  async function runNow() {
    setNotice(null)
    if (!(await persist())) return
    const report = await syncNow(db)
    if (report.status === 'ok') {
      const r = report.result
      setNotice({ tone: 'ok', text: `Synced. ${r.pulled} item${r.pulled === 1 ? '' : 's'} updated here, ${r.removed} removed here${r.uploaded ? ', cloud updated' : ''}.` })
    } else if (report.status === 'error') {
      setNotice({ tone: 'err', text: report.message })
    } else {
      setNotice({ tone: 'err', text: 'Turn on Cloud sync first.' })
    }
  }

  async function toggle(on: boolean) {
    setNotice(null)
    if (!on) {
      await saveSyncConfig(db, { enabled: false })
      return
    }
    if (!(await persist({ enabled: true }))) return
    await runNow()
  }

  async function forget() {
    await forgetSyncConfig(db)
    setWorkerUrl('')
    setToken('')
    setPassphrase('')
    setConfirmForget(false)
    setNotice({ tone: 'ok', text: 'Sync settings removed from this device. Your data and the cloud copy are untouched.' })
  }

  const ready = isSyncReady(config)
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-sm">Sync this device with the cloud</span>
        <Toggle checked={config.enabled} onChange={(v) => void toggle(v)} label="Enable cloud sync" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <Badge tone={ready ? 'emerald' : 'zinc'}>{ready ? 'On' : config.enabled ? 'Incomplete' : 'Off'}</Badge>
        {config.lastSyncedAt && <span className="text-zinc-400">Last synced {new Date(config.lastSyncedAt).toLocaleString()}{config.lastSummary ? ` · ${config.lastSummary.total} items` : ''}</span>}
      </div>
      {config.lastError && <p role="alert" className="mt-3 rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">Last sync failed: {config.lastError}</p>}

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Sync Worker URL" className="sm:col-span-2" hint="Your own Cloudflare Worker, e.g. https://ledger-sync.<account>.workers.dev">
          <Input value={workerUrl} onChange={(e) => setWorkerUrl(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://ledger-sync.your-account.workers.dev" />
        </Field>
        <Field label="Sync token" hint="The SYNC_TOKEN secret on the Worker. Stored only on this device; never included in backups.">
          <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="paste token" />
        </Field>
        <Field label="Encryption passphrase (optional)" hint="Encrypts your data on this device before upload (AES-256-GCM). Use the SAME passphrase on every device — if it is lost, the cloud copy cannot be read.">
          <Input type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="leave empty for no encryption" />
        </Field>
      </div>

      {notice && (
        <p role={notice.tone === 'err' ? 'alert' : 'status'} className={`mt-3 rounded-lg px-3 py-2 text-sm ${notice.tone === 'ok' ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300'}`}>
          {notice.text}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => void test()} disabled={testing || running}>{testing ? 'Testing…' : 'Test connection'}</Button>
        <Button variant="primary" onClick={() => void runNow()} disabled={running || !config.enabled}>{running ? 'Syncing…' : 'Sync now'}</Button>
        {!confirmForget ? (
          <Button variant="ghost" onClick={() => setConfirmForget(true)} disabled={!config.workerUrl && !config.token && !config.passphrase}>Forget settings…</Button>
        ) : (
          <span className="flex flex-wrap items-center gap-2 rounded-lg bg-zinc-950 px-3 py-2 text-xs text-zinc-300">
            Remove the address, token and passphrase from this device? (Cloud data stays.)
            <Button size="sm" variant="danger" onClick={() => void forget()}>Yes, forget</Button>
            <Button size="sm" onClick={() => setConfirmForget(false)}>Cancel</Button>
          </span>
        )}
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        Syncs automatically when the app opens, returns to the foreground, comes back online, and shortly after you edit something. Per item, the newest edit wins; deletions are remembered. Settings (notification time, vision key) are never synced.
      </p>
    </div>
  )
}
