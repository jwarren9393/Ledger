import { useEffect, useRef } from 'react'
import { onLocalChange } from '../db/db'
import { syncNow } from './syncService'

/** Do not sync more often than this on the "app became visible / came online" triggers. */
const MIN_GAP_MS = 2 * 60_000
/** After the user edits something, wait for a quiet moment, then share it (so it is not lost if the app is closed). */
const AFTER_EDIT_DELAY_MS = 20_000
const AFTER_EDIT_MIN_GAP_MS = 30_000

/**
 * Keeps devices in step without the owner thinking about it: sync when the app opens, when it comes
 * back to the foreground (at least 2 minutes apart), when the connection returns, and shortly after
 * local edits.
 *
 * All of this is a no-op unless sync is switched on and configured (`syncNow` checks), so with sync
 * dormant it never contacts anything.
 */
export function useAutoSync(): void {
  const lastRun = useRef(0)

  useEffect(() => {
    const trigger = (minGap: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      const now = Date.now()
      if (now - lastRun.current < minGap) return
      lastRun.current = now
      void syncNow()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') trigger(MIN_GAP_MS)
    }
    const onOnline = () => trigger(MIN_GAP_MS)

    let editTimer: ReturnType<typeof setTimeout> | undefined
    const stopListening = onLocalChange(() => {
      clearTimeout(editTimer)
      editTimer = setTimeout(() => trigger(AFTER_EDIT_MIN_GAP_MS), AFTER_EDIT_DELAY_MS)
    })

    trigger(0)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      clearTimeout(editTimer)
      stopListening()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [])
}
