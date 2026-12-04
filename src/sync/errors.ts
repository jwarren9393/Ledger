export type SyncErrorCode =
  | 'network' // could not reach the Worker at all
  | 'auth' // the Worker rejected the token
  | 'not-found' // wrong address
  | 'server' // the Worker answered with an error
  | 'too-large'
  | 'bad-remote' // what is in the cloud is not a Ledger snapshot
  | 'needs-passphrase' // the cloud copy is encrypted but no passphrase is set here
  | 'wrong-passphrase'
  | 'conflict' // another device kept changing the cloud copy; try again
  | 'not-configured'

/** A sync problem. The message is written for the owner and is safe to show on screen. */
export class SyncError extends Error {
  readonly code: SyncErrorCode

  constructor(code: SyncErrorCode, message: string) {
    super(message)
    this.name = 'SyncError'
    this.code = code
  }
}
