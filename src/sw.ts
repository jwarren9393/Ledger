import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'

declare const self: { __WB_MANIFEST: Array<string | { url: string; revision: string | null }> }

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
