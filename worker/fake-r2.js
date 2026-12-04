/**
 * A tiny in-memory stand-in for an R2 bucket (only the bits sync-worker.js uses). It exists so the
 * Worker can be unit-tested without a Cloudflare account. NOT part of the Worker you deploy.
 */
export class FakeBucket {
  constructor() {
    /** @type {Map<string, { bytes: Uint8Array, etag: string }>} */
    this.objects = new Map()
    this.counter = 0
  }

  async head(key) {
    const o = this.objects.get(key)
    return o ? { size: o.bytes.byteLength, httpEtag: `"${o.etag}"` } : null
  }

  async get(key) {
    const o = this.objects.get(key)
    return o ? { body: o.bytes.slice(), size: o.bytes.byteLength, httpEtag: `"${o.etag}"` } : null
  }

  async put(key, value, options = {}) {
    const existing = this.objects.get(key)
    const { onlyIf } = options
    if (onlyIf) {
      if (onlyIf.etagMatches !== undefined && (!existing || existing.etag !== onlyIf.etagMatches)) return null
      if (onlyIf.etagDoesNotMatch === '*' && existing) return null
      if (onlyIf.etagDoesNotMatch !== undefined && onlyIf.etagDoesNotMatch !== '*' && existing?.etag === onlyIf.etagDoesNotMatch) return null
    }
    this.counter += 1
    const etag = `v${this.counter}`
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value.slice(0))
    this.objects.set(key, { bytes, etag })
    return { httpEtag: `"${etag}"`, size: this.objects.get(key).bytes.byteLength }
  }
}
