import { FakeBucket } from '../../worker/fake-r2.js'
import worker, { type WorkerEnv } from '../../worker/sync-worker.js'
import { LedgerDB } from '../db/db'
import { createHttpTransport, type SyncTransport } from '../sync/httpTransport'

export const TEST_TOKEN = 'test-token-123'
export const TEST_URL = 'https://sync.example.workers.dev'

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>

/** A fake cloud: the REAL Worker script running in-process on top of an in-memory bucket. */
export function makeCloud(overrides: Partial<WorkerEnv> = {}) {
  const bucket = new FakeBucket()
  const env: WorkerEnv = { BUCKET: bucket, SYNC_TOKEN: TEST_TOKEN, ...overrides }
  const requests: { method: string; path: string; status: number }[] = []
  /** Runs once before the next PUT reaches the Worker (to simulate another device uploading first). */
  let beforePut: (() => Promise<void>) | null = null

  const fetchImpl: FetchImpl = async (input, init) => {
    if (init?.method === 'PUT' && beforePut) {
      const hook = beforePut
      beforePut = null
      await hook()
    }
    const response = await worker.fetch(new Request(input, init), env)
    requests.push({ method: init?.method ?? 'GET', path: new URL(input).pathname, status: response.status })
    return response
  }

  return {
    bucket,
    env,
    requests,
    fetchImpl,
    interceptNextPut(fn: () => Promise<void>) {
      beforePut = fn
    },
    /** A device's connection to this cloud (the real HTTP transport, talking to the in-process Worker). */
    transport(token: string = TEST_TOKEN): SyncTransport {
      return createHttpTransport(TEST_URL, token, fetchImpl)
    },
    /** The raw text currently stored in the bucket (or null). */
    stored(): string | null {
      const o = bucket.objects.get(env.OBJECT_KEY || 'ledger-data.json')
      return o ? new TextDecoder().decode(o.bytes) : null
    },
  }
}

let counter = 0
/** A fresh, empty device database (its own IndexedDB). */
export async function makeDevice(): Promise<LedgerDB> {
  const database = new LedgerDB(`device-${++counter}-${Math.random().toString(36).slice(2)}`)
  await database.open()
  return database
}
