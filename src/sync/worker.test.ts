import { describe, expect, it } from 'vitest'
import { FakeBucket } from '../../worker/fake-r2.js'
import worker, { type WorkerEnv } from '../../worker/sync-worker.js'
import { TEST_TOKEN, makeCloud } from '../test/syncHarness'

const BASE = 'https://sync.example.workers.dev'
const auth = { Authorization: `Bearer ${TEST_TOKEN}` }
const json = (extra: Record<string, string> = {}) => ({ ...auth, 'Content-Type': 'application/json', ...extra })

async function call(env: WorkerEnv, path: string, init: RequestInit = {}) {
  return worker.fetch(new Request(`${BASE}${path}`, init), env)
}
const envWith = (o: Partial<WorkerEnv> = {}): WorkerEnv => ({ BUCKET: new FakeBucket(), SYNC_TOKEN: TEST_TOKEN, ...o })

describe('sync Worker: auth', () => {
  it('rejects missing, wrong, malformed and prefix-only tokens with 401', async () => {
    const env = envWith()
    const bad: Record<string, string>[] = [{}, { Authorization: 'Bearer nope' }, { Authorization: TEST_TOKEN }, { Authorization: 'Bearer ' }, { Authorization: `Bearer ${TEST_TOKEN}x` }, { Authorization: `Bearer ${TEST_TOKEN.slice(0, -1)}` }]
    for (const headers of bad) {
      expect((await call(env, '/ping', { headers })).status).toBe(401)
      expect((await call(env, '/sync', { headers })).status).toBe(401)
      expect((await call(env, '/sync', { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json', 'If-None-Match': '*' }, body: '{}' })).status).toBe(401)
    }
  })

  it('answers 500 until the bucket and secret are configured', async () => {
    expect((await call({ SYNC_TOKEN: TEST_TOKEN }, '/ping', { headers: auth })).status).toBe(500)
    expect((await call({ BUCKET: new FakeBucket() }, '/ping', { headers: auth })).status).toBe(500)
  })

  it('does not require a token for CORS preflight', async () => {
    const res = await call(envWith({ ALLOWED_ORIGIN: 'https://app.example' }), '/sync', { method: 'OPTIONS', headers: { Origin: 'https://app.example' } })
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example')
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('If-Match')
  })
})

describe('sync Worker: /ping and /sync', () => {
  it('/ping reports {ok, hasData, size}', async () => {
    const env = envWith()
    expect(await (await call(env, '/ping', { headers: auth })).json()).toEqual({ ok: true, hasData: false, size: 0 })
    await call(env, '/sync', { method: 'PUT', headers: json({ 'If-None-Match': '*' }), body: '{"a":1}' })
    expect(await (await call(env, '/ping', { headers: auth })).json()).toEqual({ ok: true, hasData: true, size: 7 })
  })

  it('GET /sync is 404 {empty:true} before the first upload, then returns the file with an ETag', async () => {
    const env = envWith()
    const none = await call(env, '/sync', { headers: auth })
    expect(none.status).toBe(404)
    expect(await none.json()).toMatchObject({ empty: true })
    await call(env, '/sync', { method: 'PUT', headers: json({ 'If-None-Match': '*' }), body: '{"hello":"world"}' })
    const got = await call(env, '/sync', { headers: auth })
    expect(got.status).toBe(200)
    expect(got.headers.get('ETag')).toBeTruthy()
    expect(await got.json()).toEqual({ hello: 'world' })
  })

  it('tolerates a trailing slash and uses OBJECT_KEY', async () => {
    const bucket = new FakeBucket()
    const env = envWith({ BUCKET: bucket, OBJECT_KEY: 'custom.json' })
    expect((await call(env, '/sync/', { method: 'PUT', headers: json({ 'If-None-Match': '*' }), body: '{}' })).status).toBe(200)
    expect(bucket.objects.has('custom.json')).toBe(true)
    expect(envWith().BUCKET).not.toBe(bucket)
  })

  it('answers 404 for unknown paths and methods', async () => {
    const env = envWith()
    expect((await call(env, '/library', { headers: auth })).status).toBe(404)
    expect((await call(env, '/ping', { method: 'PUT', headers: json(), body: '{}' })).status).toBe(404)
    expect((await call(env, '/sync', { method: 'DELETE', headers: auth })).status).toBe(404)
  })
})

describe('sync Worker: conflict handling on PUT', () => {
  it('first upload needs If-None-Match:*; a second one with it is a 412 conflict', async () => {
    const env = envWith()
    expect((await call(env, '/sync', { method: 'PUT', headers: json({ 'If-None-Match': '*' }), body: '{"v":1}' })).status).toBe(200)
    const again = await call(env, '/sync', { method: 'PUT', headers: json({ 'If-None-Match': '*' }), body: '{"v":2}' })
    expect(again.status).toBe(412)
    expect(await again.json()).toMatchObject({ conflict: true })
  })

  it('If-Match replaces when current, 412 when stale; a weak ETag form is accepted', async () => {
    const env = envWith()
    const first = await call(env, '/sync', { method: 'PUT', headers: json({ 'If-None-Match': '*' }), body: '{"v":1}' })
    const etag1 = first.headers.get('ETag')!
    const second = await call(env, '/sync', { method: 'PUT', headers: json({ 'If-Match': etag1 }), body: '{"v":2}' })
    expect(second.status).toBe(200)
    const etag2 = second.headers.get('ETag')!
    expect(etag2).not.toBe(etag1)

    const stale = await call(env, '/sync', { method: 'PUT', headers: json({ 'If-Match': etag1 }), body: '{"v":3}' })
    expect(stale.status).toBe(412)
    expect(await (await call(env, '/sync', { headers: auth })).json()).toEqual({ v: 2 }) // untouched by the failed write

    const weak = await call(env, '/sync', { method: 'PUT', headers: json({ 'If-Match': `W/${etag2}` }), body: '{"v":4}' })
    expect(weak.status).toBe(200)
  })

  it('If-Match against an empty bucket is a conflict, not a silent create', async () => {
    const env = envWith()
    expect((await call(env, '/sync', { method: 'PUT', headers: json({ 'If-Match': '"v1"' }), body: '{}' })).status).toBe(412)
  })

  it('428 without any precondition', async () => {
    const env = envWith()
    expect((await call(env, '/sync', { method: 'PUT', headers: json(), body: '{}' })).status).toBe(428)
  })

  it('415 unless the body is declared JSON; 400 for empty or invalid JSON; 413 when too large', async () => {
    const env = envWith()
    const pre = { 'If-None-Match': '*' }
    expect((await call(env, '/sync', { method: 'PUT', headers: { ...auth, ...pre, 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415)
    expect((await call(env, '/sync', { method: 'PUT', headers: json(pre), body: '' })).status).toBe(400)
    expect((await call(env, '/sync', { method: 'PUT', headers: json(pre), body: 'not json' })).status).toBe(400)
    const big = JSON.stringify({ pad: 'x'.repeat(10 * 1024 * 1024 + 10) })
    expect((await call(env, '/sync', { method: 'PUT', headers: json(pre), body: big })).status).toBe(413)
  })
})

describe('sync Worker: CORS', () => {
  it('echoes an allowed origin, falls back to the first for others, exposes ETag, and adds CORS to errors', async () => {
    const env = envWith({ ALLOWED_ORIGIN: 'https://a.example, https://b.example/' })
    const ok = await call(env, '/ping', { headers: { ...auth, Origin: 'https://b.example' } })
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://b.example')
    expect(ok.headers.get('Access-Control-Expose-Headers')).toBe('ETag')
    const other = await call(env, '/ping', { headers: { ...auth, Origin: 'https://evil.example' } })
    expect(other.headers.get('Access-Control-Allow-Origin')).toBe('https://a.example')
    const denied = await call(env, '/ping', { headers: { Origin: 'https://a.example' } })
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Access-Control-Allow-Origin')).toBe('https://a.example')
  })

  it('the in-process cloud used by the other tests really is this Worker', async () => {
    const cloud = makeCloud()
    expect(await cloud.transport().ping()).toEqual({ hasData: false, size: 0 })
    await expect(makeCloud().transport('wrong-token').ping()).rejects.toMatchObject({ code: 'auth' })
  })
})
