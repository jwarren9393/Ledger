import { SCHEMA_VERSION, type BackupFile } from '../db/types'
import { SyncError } from './errors'
import { sanitizeSnapshot } from './sanitize'
import { snapshotToBackup, type Snapshot } from './snapshot'

/**
 * What is stored in the cloud.
 *
 *  - No passphrase: the file is simply a normal Ledger **JSON backup** (so you can download it from
 *    R2 and restore it by hand if you ever need to).
 *  - With a passphrase: the backup JSON is encrypted on this device (AES-256-GCM, key from
 *    PBKDF2-SHA-256) and wrapped in a small envelope. The cloud only ever sees scrambled bytes.
 *    (Same envelope structure as the Boundless app; only the `format` tag differs.)
 */
export const SYNC_ENVELOPE_FORMAT = 'ledger-sync-encrypted'
export const SYNC_ENVELOPE_VERSION = 1
export const DEFAULT_KDF_ITERATIONS = 250_000
const MIN_ITERATIONS = 1_000
const MAX_ITERATIONS = 5_000_000

interface EncryptedEnvelope {
  format: typeof SYNC_ENVELOPE_FORMAT
  version: number
  kdf: 'PBKDF2-SHA256'
  iterations: number
  /** Base64. */
  salt: string
  iv: string
  ciphertext: string
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** Turns a snapshot into the text that is uploaded. `passphrase === ''` means "do not encrypt". */
export async function encodeRemote(snapshot: Snapshot, passphrase: string, iterations: number = DEFAULT_KDF_ITERATIONS): Promise<string> {
  const plain = JSON.stringify(snapshotToBackup(snapshot))
  if (!passphrase) return plain

  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, iterations)
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)))
  const envelope: EncryptedEnvelope = {
    format: SYNC_ENVELOPE_FORMAT,
    version: SYNC_ENVELOPE_VERSION,
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(cipher),
  }
  return JSON.stringify(envelope)
}

function isEnvelope(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && (raw as Record<string, unknown>).format === SYNC_ENVELOPE_FORMAT
}

/** Reads what was downloaded: decrypts if needed, then validates + sanitises it. */
export async function decodeRemote(text: string, passphrase: string): Promise<Snapshot> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new SyncError('bad-remote', 'The file in the cloud is not valid JSON, so it is not Ledger data.')
  }

  let parsed: unknown = raw
  if (isEnvelope(raw)) {
    if (!passphrase) {
      throw new SyncError('needs-passphrase', 'The data in the cloud is encrypted. Enter the same passphrase you used on the other device.')
    }
    if (
      raw.version !== SYNC_ENVELOPE_VERSION ||
      typeof raw.salt !== 'string' ||
      typeof raw.iv !== 'string' ||
      typeof raw.ciphertext !== 'string' ||
      typeof raw.iterations !== 'number' ||
      !Number.isInteger(raw.iterations) ||
      raw.iterations < MIN_ITERATIONS ||
      raw.iterations > MAX_ITERATIONS
    ) {
      throw new SyncError('bad-remote', 'The encrypted data in the cloud is damaged or was made by a newer version of Ledger.')
    }
    let plain: string
    try {
      const key = await deriveKey(passphrase, fromBase64(raw.salt), raw.iterations)
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(raw.iv) }, key, fromBase64(raw.ciphertext))
      plain = new TextDecoder().decode(bytes)
    } catch {
      throw new SyncError('wrong-passphrase', 'Could not decrypt the cloud data. The passphrase is probably different from the one used on the other device.')
    }
    try {
      parsed = JSON.parse(plain)
    } catch {
      throw new SyncError('bad-remote', 'The decrypted cloud data is not valid JSON.')
    }
  }
  // (An unencrypted cloud copy while a passphrase is set here is accepted; the next upload encrypts it.)

  const b = parsed as Partial<BackupFile> | null
  if (!b || b.app !== 'ledger' || typeof b.data !== 'object' || !b.data) {
    throw new SyncError('bad-remote', 'The data in the cloud is not a Ledger snapshot.')
  }
  if (typeof b.schemaVersion === 'number' && b.schemaVersion > SCHEMA_VERSION) {
    throw new SyncError('bad-remote', 'The cloud data was written by a newer version of Ledger. Update the app on this device first.')
  }
  try {
    return sanitizeSnapshot(b.data).snapshot
  } catch (e) {
    throw new SyncError('bad-remote', e instanceof Error ? e.message : 'The cloud data cannot be read.')
  }
}
