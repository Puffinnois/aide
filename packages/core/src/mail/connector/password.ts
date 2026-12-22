import type { SecretStore } from '../stores/secrets.js'
import { CoreError } from '../../errors.js'
import { MailConnectorError } from './errors.js'
import type { ConnectMailbox } from './index.js'
import type { ConnectOptions, MailConnection } from './types.js'

/**
 * Connects to a mailbox whose `signInMode` is `password`. With no stored password, or one that
 * does not open, nothing is sent: it rejects with `wrong-password`, as only typing it again helps.
 */
export async function connectWithPassword(
  connect: ConnectMailbox,
  secrets: Pick<SecretStore, 'read'>,
  mailbox: { id: string; address: string },
  options: Omit<ConnectOptions, 'auth'>,
): Promise<MailConnection> {
  let password: string | undefined
  try {
    password = secrets.read(mailbox.id, 'mail-password')
  } catch (error) {
    if (!(error instanceof CoreError && error.code === 'SECRET_UNREADABLE')) throw error
  }
  if (password === undefined) throw new MailConnectorError('wrong-password', 'no-password')
  return connect({ ...options, auth: { kind: 'password', user: mailbox.address, password } })
}
