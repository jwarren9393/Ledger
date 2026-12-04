import { SyncError } from './errors'

/** What the Worker returns for "give me the snapshot". */
export interface RemoteSnapshot {
  body: string
  /** Opaque version tag; sent back on upload so two devices cannot overwrite each other blindly. */
  etag: string
}

export type PushResult = { ok: true; etag: string } | { ok: false; reason: 'conflict' }

export interface PingResult {
  hasData: boolean
  /** Size of the cloud copy in bytes (when there is one). */
  size?: number
}

/** The three things sync needs from the cloud. The real one talks HTTP; tests can swap it. */
export interface SyncTransport {
  ping(): Promise<PingResult>
  pull(): Promise<RemoteSnapshot | null>
  /** `etag` = the version we merged with (`null` = the cloud was empty). */
  push(body: string, etag: string | null): Promise<PushResult>
}

const NOT_A_WORKER_MESSAGE =
  'The address is not the sync Worker. Use the Worker address (it looks like https://ledger-sync.<account>.workers.dev), not the address of the app itself.'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

async function serverMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown }
    if (typeof data.error === 'string' && data.error) return data.error
  } catch {
    /* not JSON — fall through */
  }
  return `HTTP ${res.status}`
}

async function failure(res: Response): Promise<SyncError> {
  if (res.status === 401 || res.status === 403) {
    return new SyncError('auth', 'The sync server rejected the access token. Check that it matches the SYNC_TOKEN secret on your Worker.')
  }
  if (res.status === 404) {
    return new SyncError('not-found', 'The sync server did not recognise the request. Check the Worker address (it should look like https://name.account.workers.dev).')
  }
  if (res.status === 413) return new SyncError('too-large', 'The data is too large for the sync server.')
  return new SyncError('server', `The sync server reported a problem: ${await serverMessage(res)}`)
}

/**
 * Talks to the owner's Worker (see `worker/sync-worker.js`). The browser only ever holds the Worker
 * address and a token — never any Cloudflare/R2 key. `fetchImpl` is injectable so tests can call the
 * real Worker code in-process.
 */
export function createHttpTransport(workerUrl: string, token: string, fetchImpl?: FetchLike): SyncTransport {
  const base = workerUrl.replace(/\/+$/, '')
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init))

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await doFetch(`${base}${path}`, {
        ...init,
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token.trim()}`, ...(init.headers as Record<string, string> | undefined) },
      })
    } catch {
      throw new SyncError('network', 'Could not reach the sync server. Check your internet connection, the Worker address, and that the Worker lets this site in (ALLOWED_ORIGIN).')
    }
  }

  return {
    async ping() {
      const res = await call('/ping')
      if (!res.ok) throw await failure(res)
      const data = (await res.json().catch(() => null)) as { ok?: unknown; hasData?: unknown; size?: unknown } | null
      // A wrong address (e.g. the app's own web address) answers 200 with a web page, not the Worker's JSON.
      if (!data || data.ok !== true) throw new SyncError('not-found', NOT_A_WORKER_MESSAGE)
      return { hasData: data.hasData === true, size: typeof data.size === 'number' ? data.size : undefined }
    },

    async pull() {
      const res = await call('/sync')
      if (res.status === 404) {
        // Distinguish "nothing uploaded yet" (the Worker says so) from "wrong address".
        const data = (await res.json().catch(() => ({}))) as { empty?: unknown }
        if (data.empty === true) return null
        throw await failure(res)
      }
      if (!res.ok) throw await failure(res)
      const etag = res.headers.get('ETag')
      if (!etag) {
        throw new SyncError('server', `The sync server did not send a version tag (ETag). Either the address is not the sync Worker, or the Worker script is out of date. ${NOT_A_WORKER_MESSAGE}`)
      }
      return { body: await res.text(), etag }
    },

    async push(body, etag) {
      const res = await call('/sync', {
        method: 'PUT',
        body,
        headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
      })
      if (res.status === 412) return { ok: false, reason: 'conflict' }
      if (!res.ok) throw await failure(res)
      return { ok: true, etag: res.headers.get('ETag') ?? '' }
    },
  }
}
