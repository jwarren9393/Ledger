import type { WorkerBucket } from './sync-worker'

export declare class FakeBucket implements WorkerBucket {
  objects: Map<string, { bytes: Uint8Array; etag: string }>
  counter: number
  head(key: string): Promise<{ size: number } | null>
  get(key: string): Promise<{ body: BodyInit | null; httpEtag: string } | null>
  put(
    key: string,
    value: ArrayBuffer,
    options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string }; httpMetadata?: { contentType?: string } },
  ): Promise<{ httpEtag: string } | null>
}
