import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'
import { markCancelled, markPaid } from './lib/actions'
import { runReminderCheck } from './lib/reminderRunner'
import type { NotificationSpec } from './lib/reminders'

/**
 * Ledger service worker.
 *  1. Precaches the app shell so the app loads and works 100% offline.
 *  2. Runtime-caches the self-hosted OCR assets (/ocr/*) on first use.
 *  3. Fires 1-day-before reminders (periodic background sync + page nudges) from the shared Dexie DB.
 *  4. Handles "Mark Paid" / "Mark Cancelled" notification actions directly against IndexedDB.
 *
 * DOM and WebWorker typings conflict, so the few SW APIs used here are typed minimally.
 * NOTE: `self.__WB_MANIFEST` must stay a literal expression — Workbox replaces it at build time.
 */
interface SWScope {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>
  skipWaiting(): Promise<void>
  clients: {
    claim(): Promise<void>
    matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<
      Array<{ url: string; focus(): Promise<unknown>; navigate?(url: string): Promise<unknown> }>
    >
    openWindow(url: string): Promise<unknown>
  }
  registration: { showNotification(title: string, o?: object): Promise<void> }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener(type: string, listener: (e: any) => void): void
}
declare const self: SWScope

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')))

registerRoute(
  ({ url }) => url.pathname.startsWith('/ocr/'),
  new CacheFirst({
    cacheName: 'ocr-assets-v1',
    plugins: [new ExpirationPlugin({ maxEntries: 12 })],
  }),
)

self.addEventListener('install', () => void self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting()
  if (e.data?.type === 'CHECK_REMINDERS') e.waitUntil(checkReminders())
})

const PERIODIC_SYNC_TAG = 'ledger-reminders'
self.addEventListener('periodicsync', (e) => {
  if (e.tag === PERIODIC_SYNC_TAG) e.waitUntil(checkReminders())
})

async function show(spec: NotificationSpec): Promise<void> {
  await self.registration.showNotification(spec.title, {
    body: spec.body,
    tag: spec.tag,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: spec.data,
    actions: spec.actions,
  })
}

function checkReminders(): Promise<number> {
  return runReminderCheck(show, typeof Notification !== 'undefined' && Notification.permission === 'granted')
}

async function openApp(hash: string): Promise<void> {
  const url = `/#${hash}`
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const existing = wins[0]
  if (existing) {
    await existing.focus()
    try {
      await existing.navigate?.(url)
    } catch {
      /* unsupported: focus is enough */
    }
    return
  }
  await self.clients.openWindow(url)
}

self.addEventListener('notificationclick', (e) => {
  const n = e.notification
  const data = (n.data ?? {}) as { subId?: string; kind?: string; manageUrl?: string; key?: string }
  n.close()

  e.waitUntil(
    (async () => {
      if (e.action === 'open-manage' && data.manageUrl) {
        await self.clients.openWindow(data.manageUrl)
        return
      }
      if ((e.action === 'paid' || e.action === 'cancelled') && data.subId) {
        const sub = e.action === 'paid' ? await markPaid(data.subId) : await markCancelled(data.subId)
        if (sub) {
          await self.registration.showNotification(e.action === 'paid' ? 'Marked paid' : 'Marked cancelled', {
            body:
              e.action === 'paid'
                ? `${sub.name}: next due ${sub.nextChargeDate ?? '—'}.`
                : `${sub.name}: no further charges. Access until ${sub.accessEndDate ?? '—'}.`,
            tag: `${data.key ?? data.subId}:done`,
            icon: '/pwa-192x192.png',
            silent: true,
          })
        }
        return
      }
      await openApp(data.kind === 'trial-end' ? '/trials' : '/active')
    })(),
  )
})
