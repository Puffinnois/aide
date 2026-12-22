// The first half of the authorization code flow with PKCE (RFC 7636), for a public client.
import { createHash, randomBytes } from 'node:crypto'
import { MICROSOFT_SCOPES } from './config.js'

/** 256 random bits, as 43 characters a URL takes as they are: a `state`, or a PKCE verifier. */
export const randomToken = (): string => randomBytes(32).toString('base64url')

/** What Microsoft is shown of the verifier (S256). Only who has the verifier can use the code. */
export const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')

export interface AuthorizeRequest {
  endpoint: string
  clientId: string
  redirectUri: string
  state: string
  verifier: string
  /** The address, which Microsoft's page fills in. */
  loginHint: string
}

export function authorizeUrl({ endpoint, clientId, redirectUri, state, verifier, loginHint }: AuthorizeRequest): string {
  const query = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: MICROSOFT_SCOPES,
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
    login_hint: loginHint,
  })
  // "+" for a space is a form's convention, which not every reader of a URL follows. A real "+" is %2B here.
  return `${endpoint}?${query.toString().replaceAll('+', '%20')}`
}
