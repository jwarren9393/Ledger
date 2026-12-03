import { runReminderCheck } from './reminderRunner'
import type { NotificationSpec } from './reminders'

export const PERIODIC_SYNC_TAG = 'ledger-reminders'

export function notificationsSupported(): boolean {
  return typeof Notification !== 'undefined' && 'serviceWorker' in navigator
}

export function permission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported'
}

export async function requestPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notificationsSupported()) return 'unsupported'
  const p = await Notification.requestPermission()
  if (p === 'granted') await registerPeriodicSync()
  return p
}

/** Installed Chromium PWAs can wake the SW periodically; elsewhere this is a harmless no-op. */
export async function registerPeriodicSync(): Promise<boolean> {
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      periodicSync?: { register(tag: string, o: { minInterval: number }): Promise<void> }
    }
    if (!reg.periodicSync) return false
    await reg.periodicSync.register(PERIODIC_SYNC_TAG, { minInterval: 6 * 60 * 60 * 1000 })
    return true
  } catch {
    return false
  }
}

async function show(spec: NotificationSpec): Promise<void> {
  const reg = await navigator.serviceWorker.ready
  await reg.showNotification(spec.title, {
    body: spec.body,
    tag: spec.tag,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: spec.data,
    // `actions` is valid on SW-shown notifications but missing from lib.dom typings.
    ...({ actions: spec.actions } as object),
  } as NotificationOptions)
}

/** Run a reminder check from the page. Safe to call often — de-duped by reminderKey. */
export async function checkRemindersNow(): Promise<number> {
  if (!notificationsSupported()) return 0
  return runReminderCheck(show, Notification.permission === 'granted')
}

/** Launch + foreground + hourly checks, plus a one-shot nudge to the SW. Returns a stop fn. */
export function startReminderScheduler(): () => void {
  void checkRemindersNow()
  const onVisible = () => document.visibilityState === 'visible' && void checkRemindersNow()
  document.addEventListener('visibilitychange', onVisible)
  const t = window.setInterval(() => void checkRemindersNow(), 60 * 60 * 1000)
  if (Notification?.permission === 'granted') void registerPeriodicSync()
  return () => {
    document.removeEventListener('visibilitychange', onVisible)
    window.clearInterval(t)
  }
}

export async function sendTestNotification(): Promise<void> {
  await show({
    title: 'Ledger test notification',
    body: 'Reminders will look like this, exactly one day before something is due.',
    tag: `test-${Date.now()}`,
    data: { subId: '', kind: 'renewal', dueDate: '', key: 'test' },
    actions: [],
  })
}
