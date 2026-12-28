// The connection to the user's own mail server: the only part of the mail code, with the Outlook
// sign-in (oauth/), that reaches the network (spec §13). It only reads, over TLS with a verified
// certificate, and nothing here can turn either off.
import { openImap } from './imap.js'
import type { ConnectOptions, MailConnection } from './types.js'

/** Connects and signs in. Rejects with a MailConnectorError, or with the signal's reason. */
export const connectMailbox = (options: ConnectOptions): Promise<MailConnection> => openImap(options)

/** For a caller that takes its connector as an option, so a test can hand it another. */
export type ConnectMailbox = typeof connectMailbox

export { MailConnectorError, type MailFailureReason } from './errors.js'
export { connectWithPassword } from './password.js'
export { MAIL_PRESETS, type MailServer } from './presets.js'
export type {
  CallOptions,
  ConnectOptions,
  ExpectedAttachment,
  FetchedAttachment,
  IdleResult,
  InboxState,
  MailAuth,
  MailConnection,
  MailTimeouts,
  MessageHead,
  UidQuery,
} from './types.js'
