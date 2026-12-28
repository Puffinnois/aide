// The Outlook sign-in (spec §8.1): OAuth 2 with a code and PKCE, through the system browser.
// `createMicrosoftSignIn` makes the one object the sync and the API need of it.
import type { MailSettings } from '@aide/shared'
import type { Clock } from '../../../clock.js'
import type { Db } from '../../../db/open.js'
import type { MailStores } from '../../stores/index.js'
import type { SecretStore } from '../../stores/secrets.js'
import type { ConnectMailbox } from '../index.js'
import type { ConnectOptions, MailConnection } from '../types.js'
import { MICROSOFT_APPLICATION_ID, MICROSOFT_APPLICATION_ID_PLACEHOLDER, MICROSOFT_ENDPOINTS, type MicrosoftEndpoints } from './config.js'
import { connectWithSignIn } from './connect.js'
import { MicrosoftSignIns } from './sign-ins.js'
import type { TokenFetch } from './token-endpoint.js'
import { AccessTokens } from './tokens.js'

export { MICROSOFT_APPLICATION_ID, MICROSOFT_APPLICATION_ID_PLACEHOLDER } from './config.js'
export { MicrosoftSignIns, SignInStartError, type SignInStartErrorCode, type SignInTarget } from './sign-ins.js'
export type { TokenFetch } from './token-endpoint.js'
export { AccessTokens, type AccessTokenOptions } from './tokens.js'

export interface MicrosoftSignInDeps {
  db: Db
  stores: Pick<MailStores, 'mailboxes' | 'settings'>
  secrets: SecretStore
  connect: ConnectMailbox
  fetch: TokenFetch
  clock: Clock
  log: (line: string) => void
  /** A sign-in ended well: the mailbox is saved as `syncing`. `added` is false for one signed in again. */
  onSignedIn?: (mailboxId: string, added: boolean) => void
  /** For tests alone, as is the next one: Microsoft's own unless given. */
  endpoints?: MicrosoftEndpoints
  shippedApplicationId?: string
}

export interface MicrosoftSignIn {
  signIns: MicrosoftSignIns
  tokens: AccessTokens
  /** `connectMailbox` for a mailbox whose `signInMode` is `oauth`. */
  connect(mailbox: { id: string; address: string }, options: Omit<ConnectOptions, 'auth'>): Promise<MailConnection>
  /**
   * Saves the user's own application id, or null for Aide's. When that changes the id in use, the
   * tokens given to the other one are worth nothing: every mailbox signed in with Microsoft loses
   * them and becomes `sign-in-needed`, its mail kept, and sign-ins under way are cancelled.
   * Returns those mailboxes, whose connections the caller closes and whose new status it announces.
   */
  setApplicationId(id: MailSettings['microsoftClientId']): string[]
  /** Nothing touches the network or the database after it resolves. */
  stop(): Promise<void>
}

export function createMicrosoftSignIn(deps: MicrosoftSignInDeps): MicrosoftSignIn {
  const { clock, connect, db, fetch, log, secrets, stores } = deps
  const { mailboxes, settings } = stores
  const endpoints = deps.endpoints ?? MICROSOFT_ENDPOINTS
  const shipped = deps.shippedApplicationId ?? MICROSOFT_APPLICATION_ID
  const applicationId = () => (settings.mail().microsoftClientId ?? shipped).toLowerCase()

  const tokens = new AccessTokens({ fetch, endpoint: endpoints.token, clientId: applicationId, secrets, clock, log })
  const signIns = new MicrosoftSignIns({
    db,
    mailboxes,
    settings,
    tokens,
    connect,
    fetch,
    endpoints,
    clientId: () => (applicationId() === MICROSOFT_APPLICATION_ID_PLACEHOLDER ? undefined : applicationId()),
    clock,
    log,
    onSignedIn: deps.onSignedIn,
  })

  return {
    signIns,
    tokens,
    connect: (mailbox, options) => connectWithSignIn(connect, tokens, mailbox, options),
    setApplicationId: (id) => {
      const before = applicationId()
      const affected = db.transaction(() => {
        settings.updateMail({ microsoftClientId: id }, clock.now())
        if (applicationId() === before) return undefined
        const signedIn = mailboxes.list().filter((m) => m.signInMode === 'oauth')
        for (const { id: mailboxId, status } of signedIn) {
          tokens.forget(mailboxId)
          mailboxes.setStatus(mailboxId, { state: 'sign-in-needed', lastSyncedAt: status.lastSyncedAt, error: 'sign-in-expired' })
        }
        return signedIn.map((m) => m.id)
      })()
      if (affected === undefined) return []
      signIns.cancelAll()
      return affected
    },
    stop: async () => {
      await Promise.all([signIns.stop(), tokens.stop()])
    },
  }
}
