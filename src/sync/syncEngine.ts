import type { LedgerDB } from '../db/db'
import { decodeRemote, encodeRemote } from './envelope'
import { SyncError } from './errors'
import type { SyncTransport } from './httpTransport'
import { diffCounts, mergeSnapshots, snapshotsEqual } from './merge'
import { countRows, emptySnapshot, isEmptySnapshot, transformLocal, type Snapshot } from './snapshot'

export interface SyncResult {
  /** Epoch ms when the sync finished. */
  at: number
  /** Rows on THIS device that were added/changed by the sync. */
  pulled: number
  /** Rows removed on THIS device because they were deleted elsewhere. */
  removed: number
  /** Whether a newer snapshot was uploaded. */
  uploaded: boolean
  /** The cloud had nothing yet (first sync from this setup). */
  remoteWasEmpty: boolean
  /** Rows in the snapshot after the sync. */
  total: number
}

/**
 * Merges `incoming` into the local database in ONE transaction (read local → merge → write).
 * Doing all three together means an edit the user makes while the sync is running can never be
 * overwritten by a stale copy. Nothing is written when the merge changes nothing.
 */
export async function mergeIntoLocal(database: LedgerDB, incoming: Snapshot): Promise<{ merged: Snapshot; pulled: number; removed: number }> {
  const { before, after } = await transformLocal(database, (local) => {
    const merged = mergeSnapshots(local, incoming)
    return snapshotsEqual(local, merged) ? null : merged
  })
  return { merged: after, ...diffCounts(before, after) }
}

/**
 * One sync round:
 *   1. download the cloud snapshot (decrypt + validate + sanitise it)
 *   2. merge it into this device ("newest edit wins", deletions remembered as tombstones)
 *   3. if the result differs from the cloud copy, upload it — but only if nobody else uploaded in
 *      the meantime (the Worker checks the ETag). If someone did, start again from step 1.
 *
 * App settings (notification prefs, the BYOK vision key, these sync credentials) are never included.
 */
export async function runSync(
  database: LedgerDB,
  options: { passphrase: string; transport: SyncTransport; now?: () => number; maxAttempts?: number },
): Promise<SyncResult> {
  const { passphrase, transport } = options
  const now = options.now ?? Date.now
  const maxAttempts = options.maxAttempts ?? 4

  let pulled = 0
  let removed = 0
  let remoteWasEmpty = false

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const remote = await transport.pull()
    remoteWasEmpty = remote === null
    const incoming = remote ? await decodeRemote(remote.body, passphrase) : emptySnapshot()

    const merge = await mergeIntoLocal(database, incoming)
    pulled += merge.pulled
    removed += merge.removed
    const { merged } = merge
    const done = (uploaded: boolean): SyncResult => ({ at: now(), pulled, removed, uploaded, remoteWasEmpty, total: countRows(merged) })

    if (remote && snapshotsEqual(incoming, merged)) return done(false)

    // Nothing to share yet (brand-new empty install) → do not create an empty cloud file.
    if (!remote && isEmptySnapshot(merged)) return done(false)

    const pushed = await transport.push(await encodeRemote(merged, passphrase), remote?.etag ?? null)
    if (pushed.ok) return done(true)
    // conflict → another device uploaded between our download and upload; go round again.
  }

  throw new SyncError('conflict', 'Another device kept changing the cloud data while syncing. Try again in a moment.')
}
