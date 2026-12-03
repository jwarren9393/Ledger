import { useCallback, useEffect, useState } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  // Capture as early as possible (module load) — the event can fire before React mounts.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BeforeInstallPromptEvent
    listeners.forEach((l) => l())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    listeners.forEach((l) => l())
  })
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function isIOS(): boolean {
  const ua = navigator.userAgent
  const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  return /iPad|iPhone|iPod/.test(ua) || iPadOS
}

/** True for Safari (the only iOS browser that can "Add to Home Screen" a PWA with full support). */
function isIOSSafari(): boolean {
  return isIOS() && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent)
}

export function useInstall() {
  const [, force] = useState(0)
  useEffect(() => {
    const l = () => force((n) => n + 1)
    listeners.add(l)
    return () => void listeners.delete(l)
  }, [])

  const install = useCallback(async () => {
    if (!deferred) return 'unavailable' as const
    await deferred.prompt()
    const { outcome } = await deferred.userChoice
    deferred = null
    listeners.forEach((l) => l())
    return outcome
  }, [])

  const standalone = typeof window !== 'undefined' && isStandalone()
  return {
    canPrompt: !!deferred && !standalone,
    install,
    standalone,
    showIOSHint: typeof window !== 'undefined' && isIOS() && !standalone,
    iosSafari: typeof window !== 'undefined' && isIOSSafari(),
  }
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

export interface StorageStatus {
  supported: boolean
  persisted: boolean | null
  usage?: number
  quota?: number
  requestPersist: () => Promise<void>
}

export function useStorageStatus(): StorageStatus {
  const [state, setState] = useState<Omit<StorageStatus, 'requestPersist'>>({ supported: 'storage' in navigator, persisted: null })

  const refresh = useCallback(async () => {
    if (!('storage' in navigator)) return
    const [persisted, est] = await Promise.all([
      navigator.storage.persisted?.().catch(() => null) ?? null,
      navigator.storage.estimate?.().catch(() => undefined),
    ])
    setState({ supported: true, persisted, usage: est?.usage, quota: est?.quota })
  }, [])

  useEffect(() => {
    void refresh()
    // Ask once; browsers grant silently for installed / engaged PWAs.
    void navigator.storage?.persist?.().then(refresh, () => {})
  }, [refresh])

  return {
    ...state,
    requestPersist: async () => {
      await navigator.storage?.persist?.()
      await refresh()
    },
  }
}

export function fmtBytes(n?: number): string {
  if (n === undefined) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}
