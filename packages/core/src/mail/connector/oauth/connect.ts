import { MailConnectorError } from '../errors.js'
import type { ConnectMailbox } from '../index.js'
import type { ConnectOptions, MailConnection } from '../types.js'
import type { AccessTokens } from './tokens.js'

/**
 * Connects to a mailbox signed in with Microsoft. A token the server refuses is replaced once: it
 * can expire early. Refused again, or not to be had, it rejects with `sign-in-expired`.
 */
export async function connectWithSignIn(
  connect: ConnectMailbox,
  tokens: AccessTokens,
  mailbox: { id: string; address: string },
  options: Omit<ConnectOptions, 'auth'>,
): Promise<MailConnection> {
  const { signal } = options
  const attempt = (accessToken: string) => connect({ ...options, auth: { kind: 'xoauth2', user: mailbox.address, accessToken } })
  const token = await tokens.get(mailbox.id, { signal })
  try {
    return await attempt(token)
  } catch (error) {
    if (!(error instanceof MailConnectorError) || error.reason !== 'token-refused') throw error
  }
  return attempt(await tokens.get(mailbox.id, { refused: token, signal }))
}
