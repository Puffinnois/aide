export type CoreErrorCode =
  /** The database could not be decrypted with the given key or passphrase. */
  | 'WRONG_KEY'
  /** Options or environment are missing or malformed. */
  | 'BAD_CONFIG'
  /** A passphrase was given but the database exists without its kdf.json. */
  | 'KDF_MISSING'
  /** The database was written by a newer version of Aide. */
  | 'SCHEMA_TOO_NEW'
  /** The HTTP server could not bind its port. */
  | 'LISTEN_FAILED'
  /** A stored secret does not open: another key, another mailbox's row, or damaged bytes. */
  | 'SECRET_UNREADABLE'

/** An expected failure with a stable code. Messages never contain secrets. */
export class CoreError extends Error {
  override readonly name = 'CoreError'

  constructor(
    readonly code: CoreErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
  }
}
