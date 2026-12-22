// Turns what imapflow, Node and the mail server say into the codes of the contract. The server's
// text is read here to choose a code, and goes no further: it can quote an address or a password.
import type { MailboxErrorCode } from '@aide/shared'
import type { MailAuth } from './types.js'

/** Finer than the code: for the log, and for a caller that decides whether to try again. */
export type MailFailureReason =
  | 'password-refused'
  /** No password is stored, or it cannot be read. */
  | 'no-password'
  | 'app-password'
  | 'imap-off'
  /** The server takes no password at all. */
  | 'no-password-login'
  /** The mail server refused the access token: it expired, or is another account's. */
  | 'token-refused'
  /** The server takes no access token at all. */
  | 'no-token-login'
  /** No refresh token is stored, or it cannot be read. */
  | 'no-grant'
  /** Microsoft refused the refresh token: revoked, expired, or a new sign-in is wanted. */
  | 'grant-refused'
  /** Microsoft does not know the application id, or does not let it sign in. */
  | 'client-refused'
  | 'certificate'
  | 'starttls-missing'
  /** The server sent something between STARTTLS and TLS: someone may be in between. */
  | 'starttls-tampered'
  /** What answered on the port does not speak TLS. */
  | 'not-tls'
  | 'tls-too-old'
  | 'tls-failed'
  | 'dns'
  | 'network'
  | 'timeout'
  | 'dropped'
  /** Too many connections, throttled, or down for now. */
  | 'busy'
  | 'command-refused'
  | 'bad-answer'
  /** The part is not the attachment that was listed. */
  | 'part-changed'
  | 'part-too-large'
  /** The sync has no connection to lend now: nothing was tried. The code says why. */
  | 'not-connected'
  | 'unexpected'

/** `message`, `stack` and the fields are made of fixed words and codes, so all can be logged. */
export class MailConnectorError extends Error {
  override readonly name = 'MailConnectorError'

  constructor(
    readonly code: MailboxErrorCode,
    readonly reason: MailFailureReason,
    /** Node's error code, or a response code of the IMAP standard. */
    readonly detail?: string,
  ) {
    super(`Mail server: ${code} (${reason}${detail === undefined ? '' : `, ${detail}`})`)
  }
}

const CERTIFICATE =
  /^(?:CERT_\w+|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_\w+|HOSTNAME_MISMATCH|INVALID_(?:CA|PURPOSE)|PATH_LENGTH_EXCEEDED|CRL_\w+|ERR_TLS_CERT_\w+)$/
const NOT_TLS = /^ERR_SSL_(?:WRONG_VERSION_NUMBER|PACKET_LENGTH_TOO_LONG|HTTPS?_\w*REQUEST|UNKNOWN_PROTOCOL|UNEXPECTED_MESSAGE|DECODE_ERROR)$/
const TLS_TOO_OLD = /^ERR_SSL_(?:UNSUPPORTED_PROTOCOL|\w*PROTOCOL_VERSION)$/
const TIMEOUT = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ETIMEOUT', 'ETIMEDOUT'])
const DNS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NODATA', 'ENODATA'])
const NETWORK = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ENETDOWN', 'EADDRNOTAVAIL', 'EACCES', 'EPERM'])
const DROPPED = new Set(['NoConnection', 'EConnectionClosed', 'StateLogout', 'ClosedAfterConnectText', 'ClosedAfterConnectTLS', 'ECONNRESET', 'ECONNABORTED', 'EPIPE'])

// Gmail: "Your account is not enabled for IMAP use." Outlook, with IMAP switched off, accepts the
// sign-in and answers every command after it "User is authenticated but not connected."
const IMAP_OFF = /not enabled for imap|imap (?:access |use )?(?:is |has been )?(?:disabled|not enabled|switched off|turned off)|enable imap|authenticated but not connected/i
// Gmail: "Application-specific password required", or "Web login required" for the account's own.
const APP_PASSWORD = /application[- ]specific password|\bapp[- ](?:specific )?password|web login required/i
const BUSY = /too many|throttl|try again|temporar|rate limit/i
/** Response codes (RFC 5530, 3501) worth naming. A server can write anything there, so others are dropped. */
const RESPONSE_CODES = new Set([
  'ALERT', 'AUTHENTICATIONFAILED', 'AUTHORIZATIONFAILED', 'EXPIRED', 'PRIVACYREQUIRED', 'CONTACTADMIN', 'NOPERM', 'INUSE',
  'EXPUNGEISSUED', 'CORRUPTION', 'SERVERBUG', 'CLIENTBUG', 'CANNOT', 'LIMIT', 'OVERQUOTA', 'NONEXISTENT', 'UNAVAILABLE',
])
const BUSY_CODES = new Set(['UNAVAILABLE', 'INUSE', 'LIMIT', 'SERVERBUG', 'CONTACTADMIN'])

/** The fields imapflow puts on its errors (2.15.1). */
interface Raw {
  code?: unknown
  message?: unknown
  tlsFailed?: unknown
  authenticationFailed?: unknown
  responseStatus?: unknown
  responseText?: unknown
  response?: unknown
  serverResponseCode?: unknown
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** `signIn`: what was offered to the server. A refusal of a token is not one of a password. */
export function toConnectorError(error: unknown, signIn: MailAuth['kind'] = 'password'): MailConnectorError {
  if (error instanceof MailConnectorError) return error
  const raw = (typeof error === 'object' && error !== null ? error : {}) as Raw
  const code = str(raw.code)
  // Only Node's and OpenSSL's own codes, which are all in this alphabet.
  const system = /^[A-Z][A-Z0-9_]{2,60}$/.test(code) ? code : undefined

  if (CERTIFICATE.test(code)) return new MailConnectorError('certificate-refused', 'certificate', system)
  if (code === 'STARTTLS_INJECTION') return new MailConnectorError('no-encryption', 'starttls-tampered')
  if (NOT_TLS.test(code)) return new MailConnectorError('no-encryption', 'not-tls', system)
  if (TLS_TOO_OLD.test(code)) return new MailConnectorError('no-encryption', 'tls-too-old', system)
  if (TIMEOUT.has(code)) return new MailConnectorError('unreachable', 'timeout')
  if (DNS.has(code)) return new MailConnectorError('unreachable', 'dns', system)
  if (NETWORK.has(code)) return new MailConnectorError('unreachable', 'network', system)
  if (DROPPED.has(code)) return new MailConnectorError('unreachable', 'dropped', system)
  if (code.startsWith('ERR_SSL_') || code === 'EPROTO') return new MailConnectorError('server-error', 'tls-failed', system)
  // imapflow's own refusal when STARTTLS is required and cannot be had has no code.
  if (raw.tlsFailed === true) return new MailConnectorError('no-encryption', 'starttls-missing')
  if (code === 'ETHROTTLE') return new MailConnectorError('server-error', 'busy')

  const said = `${str(raw.responseText)} ${str(raw.response)}`
  const refused = raw.responseStatus === 'NO' || raw.responseStatus === 'BAD'
  const answer = str(raw.serverResponseCode)
  const detail = RESPONSE_CODES.has(answer) ? answer : undefined
  if (IMAP_OFF.test(said)) return new MailConnectorError('imap-disabled', 'imap-off', detail)
  if (raw.authenticationFailed === true && refused) {
    if (signIn === 'password' && APP_PASSWORD.test(said)) return new MailConnectorError('app-password-required', 'app-password', detail)
    if (BUSY_CODES.has(answer) || BUSY.test(said)) return new MailConnectorError('server-error', 'busy', detail)
    if (signIn === 'xoauth2') return new MailConnectorError('sign-in-expired', 'token-refused', detail)
    return new MailConnectorError('wrong-password', 'password-refused', detail)
  }
  // Refused before anything was sent: LOGINDISABLED, or no mechanism in common.
  if (raw.authenticationFailed === true || raw.message === 'Unsupported authentication mechanism') {
    return new MailConnectorError('server-error', signIn === 'xoauth2' ? 'no-token-login' : 'no-password-login')
  }
  if (refused) return new MailConnectorError('server-error', BUSY_CODES.has(answer) || BUSY.test(said) ? 'busy' : 'command-refused', detail)
  // Everything else with a code is imapflow refusing an answer: too large, or not IMAP.
  return code === '' ? new MailConnectorError('server-error', 'unexpected') : new MailConnectorError('server-error', 'bad-answer')
}
