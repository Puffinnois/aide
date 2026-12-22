// Microsoft's side of the sign-in, scripted for the tests: see README.md. Loopback only, port
// chosen by the system. Every code and token it gives out is numbered and starts with "fake-".
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** What to do with the next request instead of answering it normally. */
export type TokenScript =
  | { status?: number; body: unknown; headers?: Record<string, string> }
  /** Never answers. */
  | { hang: true }
  | { drop: true }

interface Issued {
  clientId: string
  redirectUri: string
  challenge: string
}

export class TokenTestServer {
  /** The form of each request, in order. */
  readonly requests: Record<string, string>[] = []
  /** The access tokens good for the mail server: hand this set to ImapTestServer. */
  readonly accessTokens = new Set<string>()
  /** The refresh token accepted now, one at a time as each use replaces it. Undefined once revoked. */
  refreshToken: string | undefined
  expiresIn = 3600
  /** Whether a refresh gives a new refresh token. */
  rotates = true
  /** Everything secret it ever gave out: what no log may contain. */
  readonly secrets: string[] = []

  private readonly codes = new Map<string, Issued>()
  private readonly scripts: TokenScript[] = []
  private readonly waiters = new Set<() => void>()
  private count = 0
  private readonly server: Server = createServer((req, res) => void this.handle(req, res))

  static async start(): Promise<TokenTestServer> {
    const self = new TokenTestServer()
    await new Promise<void>((resolve, reject) => self.server.once('error', reject).listen(0, '127.0.0.1', resolve))
    return self
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/token`
  }

  /**
   * The user signed in on the page: gives where the browser is sent back to. The code works once,
   * for the client, the redirect and the PKCE challenge of that page.
   */
  authorize(authorizeUrl: string): string {
    const query = new URL(authorizeUrl).searchParams
    const need = (name: string) => query.get(name) ?? ''
    const code = this.secret('code')
    this.codes.set(code, { clientId: need('client_id'), redirectUri: need('redirect_uri'), challenge: need('code_challenge') })
    return callbackUrl(authorizeUrl, { code })
  }

  script(script: TokenScript): void {
    this.scripts.push(script)
  }

  /** The user took the access back: the refresh token is refused from now on, access tokens run out by themselves. */
  revoke(): void {
    this.refreshToken = undefined
  }

  /** Resolves when so many requests have come in. */
  async untilRequests(count: number): Promise<void> {
    while (this.requests.length < count) await new Promise<void>((resolve) => this.waiters.add(resolve))
  }

  async close(): Promise<void> {
    const closed = new Promise((resolve) => this.server.close(resolve))
    this.server.closeAllConnections()
    await closed
  }

  private secret(kind: string): string {
    const value = `fake-${kind}-${++this.count}-value`
    this.secrets.push(value)
    return value
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()))
    this.requests.push(form)
    const script = this.scripts.shift()
    const waiting = [...this.waiters]
    this.waiters.clear()
    for (const resolve of waiting) resolve()
    const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(typeof body === 'string' ? body : JSON.stringify(body))
    if (script !== undefined) {
      if ('hang' in script) return
      if ('drop' in script) return void req.socket.destroy()
      return void answer(script.status ?? 200, script.body, script.headers)
    }
    const right = req.method === 'POST' && req.headers['content-type'] === 'application/x-www-form-urlencoded' && this.accepts(form)
    if (!right) {
      // Microsoft's own shape. The description quotes the request, as real ones do in part.
      return void answer(400, { error: 'invalid_grant', error_description: `AADSTS70000: refused ${JSON.stringify(form)}`, error_codes: [70000] })
    }
    const accessToken = this.secret('access')
    this.accessTokens.add(accessToken)
    if (form.grant_type === 'authorization_code' || this.rotates) this.refreshToken = this.secret('refresh')
    answer(200, {
      token_type: 'Bearer',
      scope: 'https://outlook.office.com/IMAP.AccessAsUser.All',
      expires_in: this.expiresIn,
      ext_expires_in: this.expiresIn,
      access_token: accessToken,
      ...(form.grant_type === 'authorization_code' || this.rotates ? { refresh_token: this.refreshToken } : {}),
    })
  }

  private accepts(form: Record<string, string>): boolean {
    if (form.grant_type === 'refresh_token') return this.refreshToken !== undefined && form.refresh_token === this.refreshToken
    const issued = this.codes.get(form.code ?? '')
    this.codes.delete(form.code ?? '')
    return (
      form.grant_type === 'authorization_code' &&
      issued !== undefined &&
      issued.clientId === form.client_id &&
      issued.redirectUri === form.redirect_uri &&
      issued.challenge === createHash('sha256').update(form.code_verifier ?? '').digest('base64url')
    )
  }
}

/** Where Microsoft sends the browser back to, with these parameters and the page's own state unless given. */
export function callbackUrl(authorizeUrl: string, parameters: Record<string, string>): string {
  const query = new URL(authorizeUrl).searchParams
  return `${query.get('redirect_uri')}/?${new URLSearchParams({ state: query.get('state') ?? '', ...parameters })}`
}
