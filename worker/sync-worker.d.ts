/** Types for the plain-JS Worker so tests (TypeScript) can import it. The Worker itself stays plain JS. */
export interface WorkerBucket {
  head(key: string): Promise<{ size: number } | null>
  get(key: string): Promise<{ body: BodyInit | null; httpEtag: string } | null>
  put(
    key: string,
    value: ArrayBuffer,
    options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string }; httpMetadata?: { contentType?: string } },
  ): Promise<{ httpEtag: string } | null>
}

export interface WorkerEnv {
  BUCKET?: WorkerBucket
  SYNC_TOKEN?: string
  ALLOWED_ORIGIN?: string
  OBJECT_KEY?: string
}

declare const worker: { fetch(request: Request, env: WorkerEnv): Promise<Response> }
export default worker
