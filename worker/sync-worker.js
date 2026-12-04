/**
 * Ledger sync Worker (`ledger-sync`). Deploy: npx wrangler deploy -c worker/wrangler.toml
 * Setup walkthrough: docs/cloudflare-setup.md
 *
 * What it does: sits in front of ONE R2 bucket and lets the Ledger app (and nobody without the token)
 * read and write ONE file — a snapshot of your Ledger data. The browser never sees any R2 key; it only
 * knows this Worker's address and a secret token. The file can additionally be end-to-end encrypted by
 * the app (optional passphrase), in which case this Worker only ever stores ciphertext.
 *
 * Settings on the Worker:
 *   BUCKET          R2 bucket binding                         (required)
 *   SYNC_TOKEN      secret, set with `wrangler secret put`     (required) — sent as "Authorization: Bearer <token>"
 *   ALLOWED_ORIGIN  comma-separated list of origins that may call this from a browser (CORS)
 *   OBJECT_KEY      file name inside the bucket (default "ledger-data.json")
 *
 * Endpoints (every route except OPTIONS needs the token):
 *   GET  /ping   → { ok: true, hasData, size }
 *   GET  /sync   → the stored snapshot (+ ETag header), or 404 { empty: true } if nothing was uploaded yet
 *   PUT  /sync   → store the snapshot. Must send If-Match: <ETag> (replace what you downloaded) or
 *                  If-None-Match: * (first upload). If someone else uploaded meanwhile → 412 { conflict: true }.
 *                  428 without a precondition, 415 unless Content-Type is JSON, 413 over MAX_BYTES.
 */

const DEFAULT_OBJECT_KEY = 'ledger-data.json'
const MAX_BYTES = 10 * 1024 * 1024

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env)

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors })
    }

    try {
      if (!env.BUCKET || !env.SYNC_TOKEN) {
        return json({ error: 'The Worker is not set up yet: add the BUCKET binding and the SYNC_TOKEN secret.' }, 500, cors)
      }
      if (!(await isAuthorized(request, env.SYNC_TOKEN))) {
        return json({ error: 'Unauthorized' }, 401, cors)
      }

      const key = env.OBJECT_KEY || DEFAULT_OBJECT_KEY
      const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/'

      if (path === '/ping' && request.method === 'GET') {
        const head = await env.BUCKET.head(key)
        return json({ ok: true, hasData: head !== null, size: head ? head.size : 0 }, 200, cors)
      }

      if (path === '/sync' && request.method === 'GET') {
        const object = await env.BUCKET.get(key)
        if (object === null) return json({ error: 'Nothing has been uploaded yet.', empty: true }, 404, cors)
        return new Response(object.body, {
          status: 200,
          headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ETag: object.httpEtag },
        })
      }

      if (path === '/sync' && request.method === 'PUT') {
        return await putSnapshot(request, env, key, cors)
      }

      return json({ error: 'Not found' }, 404, cors)
    } catch {
      return json({ error: 'Unexpected error in the Worker.' }, 500, cors)
    }
  },
}

async function putSnapshot(request, env, key, cors) {
  const ifMatch = request.headers.get('If-Match')
  const ifNoneMatch = request.headers.get('If-None-Match')
  if (!ifMatch && ifNoneMatch !== '*') {
    return json({ error: 'Send If-Match (replace) or If-None-Match: * (first upload).' }, 428, cors)
  }

  // The app only ever sends JSON; refuse anything else so this bucket can't be used as a file dump.
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return json({ error: 'Content-Type must be application/json.' }, 415, cors)
  }

  const declared = Number(request.headers.get('Content-Length') || 0)
  if (declared > MAX_BYTES) return json({ error: 'Too large.' }, 413, cors)
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > MAX_BYTES) return json({ error: 'Too large.' }, 413, cors)
  if (bytes.byteLength === 0) return json({ error: 'Empty upload.' }, 400, cors)

  try {
    JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return json({ error: 'The upload is not valid JSON.' }, 400, cors)
  }

  // R2 enforces the precondition atomically, so two devices can never silently overwrite each other.
  const onlyIf = ifMatch ? { etagMatches: cleanEtag(ifMatch) } : { etagDoesNotMatch: '*' }
  const stored = await env.BUCKET.put(key, bytes, { onlyIf, httpMetadata: { contentType: 'application/json' } })
  if (stored === null) {
    return json({ error: 'The stored data changed since you downloaded it.', conflict: true }, 412, cors)
  }
  return json({ ok: true }, 200, { ...cors, ETag: stored.httpEtag })
}

/** `"abc"` or `W/"abc"` → `abc` (R2 compares the bare value). */
function cleanEtag(value) {
  return value.trim().replace(/^W\//, '').replace(/^"/, '').replace(/"$/, '')
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function corsHeaders(request, env) {
  const allowed = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  const origin = request.headers.get('Origin') || ''
  let allowOrigin = '*'
  if (allowed.length > 0) allowOrigin = allowed.includes(origin) ? origin : allowed[0]
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match, If-None-Match',
    'Access-Control-Expose-Headers': 'ETag',
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  }
}

async function isAuthorized(request, token) {
  const header = request.headers.get('Authorization') || ''
  const supplied = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!supplied) return false
  // Compare fixed-length hashes in constant time so response timing does not leak the token.
  const [a, b] = await Promise.all([sha256(supplied), sha256(token)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}
