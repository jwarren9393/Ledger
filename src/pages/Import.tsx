import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { SubscriptionFormModal, type SubDraft } from '../components/SubscriptionForm'
import { Badge, Button, Card, cx, PageHeader, Tabs, Textarea } from '../components/ui'
import { useOnline } from '../hooks/usePlatform'
import { ocrImage } from '../lib/ocr'
import { parseReceiptText, type ParsedReceipt } from '../lib/parser'
import { extractWithVision, getVisionConfig, type VisionConfig } from '../lib/vision'
import { fmtMoney } from '../lib/money'
import { fmtDate } from '../lib/dates'

type Mode = 'ocr' | 'vision' | 'text'

export function toDraft(p: ParsedReceipt): SubDraft {
  const trial = !!p.isTrial
  return {
    name: p.name,
    status: trial ? 'trial' : 'active',
    kind: p.category === 'Mobile / Utilities' || p.category === 'Housing / Storage' || p.category === 'Insurance' ? 'bill' : 'subscription',
    category: p.category,
    platform: p.platform,
    costCents: p.costCents,
    taxCents: p.taxCents,
    cadence: p.cadence,
    nextChargeDate: p.nextChargeDate,
    trialEndDate: p.trialEndDate,
    autoConverts: trial ? p.autoConverts ?? true : undefined,
    manageUrl: p.manageUrl,
    accountEmail: p.email,
    cardNetwork: p.cardNetwork,
    cardLast4: p.cardLast4,
  }
}

const FIELDS: [keyof ParsedReceipt, string][] = [
  ['name', 'Service'],
  ['costCents', 'Price'],
  ['cadence', 'Cadence'],
  ['nextChargeDate', 'Next date'],
  ['cardLast4', 'Card'],
  ['email', 'Account email'],
  ['manageUrl', 'Manage URL'],
]

export default function Import() {
  const nav = useNavigate()
  const online = useOnline()
  const [vision, setVision] = useState<VisionConfig | null>(null)
  const [mode, setMode] = useState<Mode>('ocr')
  const [text, setText] = useState('')
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null)
  const [ocrText, setOcrText] = useState<string>()
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null)
  const [draft, setDraft] = useState<SubDraft | null>(null)
  const [error, setError] = useState<string>()
  const [over, setOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => void getVisionConfig().then(setVision), [])
  useEffect(() => () => void (image && URL.revokeObjectURL(image.url)), [image])

  const finish = (p: ParsedReceipt) => {
    setParsed(p)
    setDraft(toDraft(p))
  }

  const takeFile = useCallback((f: File | Blob | null | undefined) => {
    if (!f) return
    if (!f.type.startsWith('image/')) return setError('That file is not an image.')
    setError(undefined)
    setParsed(null)
    setOcrText(undefined)
    setImage({ blob: f, url: URL.createObjectURL(f) })
    setMode((m) => (m === 'text' ? 'ocr' : m))
  }, [])

  // Paste a screenshot straight from the clipboard.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
      if (file) {
        e.preventDefault()
        takeFile(file)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [takeFile])

  async function run() {
    setError(undefined)
    try {
      if (mode === 'text') {
        if (!text.trim()) return setError('Paste some receipt text first.')
        finish(parseReceiptText(text))
        return
      }
      if (!image) return setError('Drop or choose a screenshot first.')
      if (mode === 'vision') {
        if (!vision?.enabled || !vision.apiKey) return setError('Enable the vision API and add your key in Settings first.')
        setProgress({ pct: 0.3, label: 'Asking vision model…' })
        const p = await extractWithVision(image.blob, vision)
        setOcrText(undefined)
        finish(p)
        return
      }
      setProgress({ pct: 0, label: 'Loading OCR engine…' })
      const raw = await ocrImage(image.blob, (pct, status) => setProgress({ pct, label: status }))
      setOcrText(raw)
      if (!raw.trim()) return setError('No text found in that image. Try a sharper screenshot or paste the text instead.')
      finish(parseReceiptText(raw))
    } catch (e) {
      setError(
        e instanceof Error && /fetch|network|load/i.test(e.message) && !online
          ? 'The OCR engine has not been downloaded yet and you are offline. Connect once and run Settings → "Prepare OCR for offline", or paste the text instead.'
          : `Could not read that: ${e instanceof Error ? e.message : String(e)}`,
      )
    } finally {
      setProgress(null)
    }
  }

  const found = parsed ? FIELDS.filter(([k]) => parsed[k] !== undefined).length : 0

  return (
    <>
      <PageHeader title="Import from Screenshot or Receipt" subtitle="Drop a billing screenshot or paste a receipt email. You'll confirm everything before anything is saved." />

      <div className="mb-4">
        <Tabs<Mode>
          value={mode}
          onChange={setMode}
          tabs={[
            { id: 'ocr', label: 'Screenshot (on-device OCR)' },
            { id: 'text', label: 'Paste text' },
            ...(vision?.enabled ? [{ id: 'vision' as const, label: 'Vision API' }] : []),
          ]}
        />
      </div>

      {mode !== 'text' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            takeFile(e.dataTransfer.files[0])
          }}
          className={cx('rounded-xl border-2 border-dashed p-6 text-center transition-colors', over ? 'border-emerald-500 bg-emerald-950/20' : 'border-zinc-700 bg-zinc-900/40')}
        >
          {image ? (
            <img src={image.url} alt="Selected billing screenshot" className="mx-auto max-h-72 rounded-lg" />
          ) : (
            <>
              <p className="text-sm font-medium text-zinc-200">Drop a screenshot here, paste it (Ctrl/⌘+V), or choose a file</p>
              <p className="mt-1 text-xs text-zinc-500">
                {mode === 'ocr' ? 'Text is read on this device — the image never leaves it.' : 'The image is sent to the vision provider you configured.'}
              </p>
            </>
          )}
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => takeFile(e.target.files?.[0])} />
          <div className="mt-3 flex justify-center gap-2">
            <Button onClick={() => fileRef.current?.click()}>{image ? 'Choose another' : 'Choose image'}</Button>
            {image && <Button variant="ghost" onClick={() => { setImage(null); setParsed(null); setOcrText(undefined) }}>Remove</Button>}
          </div>
        </div>
      ) : (
        <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Paste the receipt email or billing page text here…\n\ne.g. "Your free trial ends Dec 4, 2026. Then $7.99/month. Visa ending in 0741."'} />
      )}

      {mode === 'vision' && <p className="mt-2 text-xs text-amber-300">Vision mode uploads the screenshot to {vision?.baseUrl}. Use on-device OCR for sensitive images.</p>}

      <div className="mt-3 flex items-center gap-3">
        <Button variant="primary" onClick={() => void run()} disabled={!!progress}>
          {progress ? 'Reading…' : mode === 'text' ? 'Extract details' : 'Read screenshot'}
        </Button>
        {progress && (
          <div className="flex-1">
            <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${Math.max(5, progress.pct * 100)}%` }} />
            </div>
            <div className="mt-1 text-xs capitalize text-zinc-400">{progress.label}</div>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}

      {parsed && (
        <Card className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Found {found} of {FIELDS.length} key details {parsed.isTrial && <Badge tone="amber">trial</Badge>}
            </h2>
            <Button variant="primary" onClick={() => setDraft(toDraft(parsed))}>Review &amp; add</Button>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            {FIELDS.map(([k, label]) => (
              <div key={k}>
                <dt className="text-xs text-zinc-500">{label}</dt>
                <dd className={cx('truncate', parsed[k] === undefined && 'text-zinc-600')}>
                  {k === 'costCents' && parsed.costCents !== undefined
                    ? fmtMoney(parsed.costCents) + (parsed.taxCents ? ` + ${fmtMoney(parsed.taxCents)} tax` : '')
                    : k === 'nextChargeDate'
                      ? fmtDate(parsed.nextChargeDate)
                      : k === 'cardLast4' && parsed.cardLast4
                        ? `${parsed.cardNetwork ?? 'Card'} ••••${parsed.cardLast4}`
                        : parsed[k] !== undefined
                          ? String(parsed[k])
                          : 'not found'}
                </dd>
              </div>
            ))}
          </dl>
          {ocrText && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-zinc-400">Show recognized text</summary>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-950 p-3 text-xs text-zinc-400">{ocrText}</pre>
            </details>
          )}
        </Card>
      )}

      <SubscriptionFormModal
        open={!!draft}
        onClose={() => setDraft(null)}
        draft={draft}
        title="Confirm details"
        onSaved={(s) => nav(s.status === 'trial' ? '/trials' : '/active')}
      />
    </>
  )
}
