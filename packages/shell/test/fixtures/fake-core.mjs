// A stand-in for packages/core/dist/main.js that honours the same start contract, for testing the shell
// before (or without) the real core. Select it with AIDE_CORE_ENTRY=<path to this file>.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const { AIDE_DATA_DIR, AIDE_DB_KEY, AIDE_PASSPHRASE, AIDE_TOKEN, AIDE_PORT, AIDE_UI_DIR, AIDE_DEV_ORIGINS } = process.env
const devOrigins = (AIDE_DEV_ORIGINS ?? '').split(',').filter(Boolean)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

function fatal(code, message) {
  process.parentPort?.postMessage({ type: 'error', code, message })
  process.exit(1)
}

if (!AIDE_DATA_DIR || !AIDE_TOKEN || !(AIDE_DB_KEY || AIDE_PASSPHRASE)) fatal('BAD_CONFIG', 'missing environment')
if (AIDE_DB_KEY && !/^[0-9a-f]{64}$/i.test(AIDE_DB_KEY)) fatal('BAD_CONFIG', 'bad key')

// Like the real database, the first secret seen sets the lock and later starts must present the same one.
const lockFile = join(AIDE_DATA_DIR, 'fake-core-lock')
const lock = createHash('sha256').update(AIDE_DB_KEY ?? AIDE_PASSPHRASE).digest('hex')
if (!existsSync(lockFile)) writeFileSync(lockFile, lock)
else if (readFileSync(lockFile, 'utf8') !== lock) fatal('WRONG_KEY', 'the key or passphrase does not open the data')

const server = createServer(async (req, res) => {
  const origin = req.headers.origin
  if (origin && devOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  }
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname.startsWith('/v1/')) {
    if (req.headers.authorization !== `Bearer ${AIDE_TOKEN}`) return res.writeHead(401).end()
    if (url.pathname !== '/v1/status') return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ name: 'aide-core', version: '0.0.0-fake', apiVersion: 'v1', schemaVersion: 0, dataMode: 'sample', agent: false, startedAt: new Date().toISOString() }))
  }
  if (!AIDE_UI_DIR) return res.writeHead(404).end()
  const file = normalize(join(AIDE_UI_DIR, url.pathname === '/' ? 'index.html' : url.pathname))
  if (!file.startsWith(normalize(AIDE_UI_DIR))) return res.writeHead(403).end()
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(404).end()
  }
})

server.listen(Number(AIDE_PORT || 0), '127.0.0.1', () => {
  const { port } = server.address()
  process.parentPort?.postMessage({ type: 'ready', port, token: AIDE_TOKEN })
  console.log(`AIDE_READY port=${port}`)
})

const shutdown = () => {
  server.close(() => process.exit(0))
  server.closeAllConnections()
}
process.parentPort?.on('message', (event) => {
  if (event.data?.type === 'shutdown') shutdown()
})
process.on('SIGTERM', shutdown)
