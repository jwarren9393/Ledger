import { db, type LedgerDB } from '../db/db'
import { normalizeSyncConfig, SYNC_SETTING_KEY, type SyncConfig } from './config'

export async function loadSyncConfig(database: LedgerDB = db): Promise<SyncConfig> {
  const row = await database.settings.get(SYNC_SETTING_KEY)
  return normalizeSyncConfig(row?.value)
}

/** Merge `patch` into the stored config (read-modify-write in one transaction). */
export function saveSyncConfig(database: LedgerDB, patch: Partial<SyncConfig>): Promise<SyncConfig> {
  return database.transaction('rw', database.settings, async () => {
    const row = await database.settings.get(SYNC_SETTING_KEY)
    const next = { ...normalizeSyncConfig(row?.value), ...patch }
    await database.settings.put({ key: SYNC_SETTING_KEY, value: next })
    return next
  })
}

/** "Forget settings": remove the Worker address, token and passphrase from this device. Cloud data is untouched. */
export async function forgetSyncConfig(database: LedgerDB = db): Promise<void> {
  await database.settings.delete(SYNC_SETTING_KEY)
}
