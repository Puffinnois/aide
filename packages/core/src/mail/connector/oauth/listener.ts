// Where the browser brings Microsoft's answer back: a small HTTP server on this computer's own
// loopback address, open for one sign-in. It answers one request, the one with the right state,
// and gives a bare 404 to anything else.
import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

/** `error`: Microsoft's own code, for a choice to be made on it. Never shown or logged. */
export type CallbackAnswer = { code: string } | { error: string }

export interface CallbackListener {
  /** To give Microsoft, twice and the same. */
  redirectUri: string
  /** Settles once at most: never when the listener is closed first. */
  answer: Promise<CallbackAnswer>
  /** Also done by itself after the answer. */
  close(): void
}

/** Real codes are under 2 KB. */
const MAX_CODE = 8 * 1024
/** Cookies of other programs on localhost come along with the request. */
const MAX_HEADER_BYTES = 64 * 1024
const REQUEST_MS = 10_000
const PORT_TRIES = 10

const HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  Connection: 'close',
}

// The core does not know the interface's language: the page follows the browser's.
const PAGES = {
  en: {
    received: ['Back to Aide', 'Aide has Microsoft\u2019s answer. You can close this page and go back to Aide.'],
    refused: ['Not signed in', 'Microsoft did not sign you in, and nothing was added. You can close this page and go back to Aide.'],
  },
  fr: {
    received: ['Retour \u00e0 Aide', 'Aide a re\u00e7u la r\u00e9ponse de Microsoft. Vous pouvez fermer cette page et revenir \u00e0 Aide.'],
    refused: ['Connexion non effectu\u00e9e', 'Microsoft ne vous a pas connect\u00e9, et rien n\u2019a \u00e9t\u00e9 ajout\u00e9. Vous pouvez fermer cette page et revenir \u00e0 Aide.'],
  },
} as const

function page(req: IncomingMessage, kind: 'received' | 'refused'): string {
  const language = /^\s*fr\b/i.test(req.headers['accept-language'] ?? '') ? 'fr' : 'en'
  const [title, text] = PAGES[language][kind]
  return `<!doctype html>\n<html lang="${language}">\n<meta charset="utf-8">\n<title>${title}</title>\n<h1>${title}</h1>\n<p>${text}</p>\n</html>\n`
}

function same(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Microsoft's answer, when the request is it: this address, this state, and a code or an error. */
function readAnswer(req: IncomingMessage, port: number, state: string): CallbackAnswer | undefined {
  // A page elsewhere that got its own name to lead here would still send that name.
  if (req.method !== 'GET' || req.headers.host !== `localhost:${port}` || !req.url?.startsWith('/?')) return undefined
  const query = new URLSearchParams(req.url.slice(2))
  const only = (name: string) => (query.getAll(name).length === 1 ? (query.get(name) as string) : undefined)
  if (!same(only('state') ?? '', state)) return undefined
  const error = only('error')
  if (error) return { error }
  const code = only('code')
  return code && code.length <= MAX_CODE ? { code } : { error: 'no_code' }
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

/**
 * On 127.0.0.1 and ::1, same port: a browser may take "localhost" for either. A port someone else
 * has on ::1 is given up, or that program could receive the answer.
 */
async function bind(create: () => Server): Promise<{ servers: Server[]; port: number }> {
  for (let attempt = 1; ; attempt++) {
    const v4 = create()
    await listen(v4, 0, '127.0.0.1')
    const { port } = v4.address() as AddressInfo
    const v6 = create()
    try {
      await listen(v6, port, '::1')
      return { servers: [v4, v6], port }
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      // Any other reason is a computer without IPv6, where "localhost" cannot mean ::1.
      if (code !== 'EADDRINUSE' && code !== 'EACCES') return { servers: [v4], port }
      v4.close()
      if (attempt === PORT_TRIES) throw error
    }
  }
}

/** Resolves once it listens. */
export async function openCallbackListener(state: string): Promise<CallbackListener> {
  const sockets = new Set<Socket>()
  let servers: Server[] = []
  let port = 0
  let over = false
  let settle: (answer: CallbackAnswer) => void = () => {}
  const answer = new Promise<CallbackAnswer>((resolve) => (settle = resolve))

  const close = (except?: Socket) => {
    over = true
    for (const server of servers) server.close()
    // Browsers open spare connections, which would keep the server up.
    for (const socket of sockets) if (socket !== except) socket.destroy()
  }

  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const found = over ? undefined : readAnswer(req, port, state)
    if (found === undefined) {
      res.writeHead(404, HEADERS).end()
      return
    }
    // This connection ends with its answer (Connection: close).
    close(req.socket)
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' }).end(page(req, 'code' in found ? 'received' : 'refused'))
    settle(found)
  }

  const create = () => {
    const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES, headersTimeout: REQUEST_MS, requestTimeout: REQUEST_MS }, handle)
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    // Without a listener, a connection that fails to open would end the process.
    server.on('error', () => {})
    // What is not HTTP gets no answer at all.
    server.on('clientError', (_error, socket) => socket.destroy())
    return server
  }

  ;({ servers, port } = await bind(create))
  return { redirectUri: `http://localhost:${port}`, answer, close: () => close() }
}
