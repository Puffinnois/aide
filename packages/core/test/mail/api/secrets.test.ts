// What the API must never let out: a password or a token, in an answer, an event, a log line or
// on the process's own output, whatever is asked and whatever fails.
import { inspect } from 'node:util'
import { API_ERROR_CODES, ErrorSchema, ROUTES, routePath } from '@aide/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { startServer } from '../connector/helpers.js'
import { caCsv } from '../../money/import/helpers.js'
import { TEST_PASSWORD, TEST_USER } from '../imap-server/index.js'
import { callbackUrl, TokenTestServer } from '../imap-server/token-endpoint.js'
import { withFiles } from '../triage/helpers.js'
import { mailCore, mailFrom, onServer } from './helpers.js'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

it('no answer, event or log line has a password or a token, on any route', async () => {
  const output: string[] = []
  for (const stream of [process.stdout, process.stderr]) vi.spyOn(stream, 'write').mockImplementation((chunk) => output.push(String(chunk)) > 0)
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void output.push(inspect(args)))

  const microsoft = await TokenTestServer.start()
  cleanups.push(() => microsoft.close())
  const gmail = await startServer()
  gmail.add(withFiles([{ name: 'releve.csv', bytes: caCsv([{ date: '2026-11-28', label: 'SUPERMARCHE FICTIF', amount: '-42,10' }]) }]))
  const outlook = await startServer({ user: 'b@atelier.example', accessTokens: microsoft.accessTokens })
  outlook.add(mailFrom('Claire <claire@cabinet.example>', 'One'))
  const core = await mailCore({ presets: { gmail, outlook }, microsoft })
  const answers: string[] = []
  const statuses = new Map<string, number>()
  const ask = async (method: string, url: string, body?: unknown) => {
    const res = await core.call(method, url, body)
    const text = await res.text()
    answers.push(text, JSON.stringify([...res.headers]))
    statuses.set(`${method} ${url.split('?')[0]}`, res.status)
    if (!res.ok) expect(Object.keys(API_ERROR_CODES)).toContain(ErrorSchema.parse(JSON.parse(text)).error.code)
    return text === '' ? undefined : (JSON.parse(text) as Record<string, unknown>)
  }

  // Both kinds of mailbox, through the API.
  const withPassword = await ask('POST', ROUTES.mailboxes, { provider: 'gmail', address: TEST_USER, password: TEST_PASSWORD })
  const signIn = await ask('POST', ROUTES.mailSignIns, { provider: 'outlook', address: 'b@atelier.example' })
  await fetch(microsoft.authorize(signIn?.['authorizeUrl'] as string))
  const isDone = async () => {
    const state = await ask('GET', routePath(ROUTES.mailSignIn, { id: signIn?.['id'] as string }))
    if (state?.['state'] !== 'done') throw new Error('not yet')
    return state['mailboxId'] as string
  }
  const signedIn = await vi.waitFor(isDone, { interval: 5, timeout: 10_000 })
  const id = withPassword?.['id'] as string
  await Promise.all([core.upToDate(id), core.upToDate(signedIn)])

  // Every failure of a password: refused, badly formed, for the wrong mailbox, in the wrong place.
  const wrong = 'fake-refused-password'
  gmail.script('AUTHENTICATE', { reply: `NO [ALERT] ${wrong} is not right for ${TEST_USER}` })
  await ask('PATCH', routePath(ROUTES.mailbox, { id }), { password: wrong })
  await ask('PATCH', routePath(ROUTES.mailbox, { id }), { password: TEST_PASSWORD })
  await ask('PATCH', routePath(ROUTES.mailbox, { id }), { password: `${wrong}\n` })
  await ask('PATCH', routePath(ROUTES.mailbox, { id: signedIn }), { password: wrong })
  await ask('POST', ROUTES.mailboxes, onServer(gmail, { address: 'c@atelier.example', password: wrong }))
  await ask('POST', ROUTES.mailboxes, { [wrong]: wrong, password: wrong })
  const broken = await fetch(core.base + ROUTES.mailboxes, { method: 'POST', headers: { Authorization: `Bearer ${core.token}` }, body: `{"password":"${wrong}` })
  expect(broken.status).toBe(400)
  answers.push(await broken.text())
  await ask('GET', `${ROUTES.mailboxes}?password=${wrong}`)
  await ask('GET', `${ROUTES.emails}?password=${wrong}`)

  // Every route there is, with each id the interface can have.
  const emails = (await ask('GET', ROUTES.emails))?.['items'] as { id: string; subject: string }[]
  expect(emails).toHaveLength(2)
  const contact = await ask('POST', ROUTES.contacts, { sender: 'claire@cabinet.example', override: 'always-show' })
  const statement = emails.find((e) => e.subject !== 'One')?.id as string
  await ask('POST', routePath(ROUTES.emailStatementImport, { id: statement, index: '0' }), { markAsBank: true })
  const { items: runs } = (await ask('GET', ROUTES.imports)) as { items: { id: string }[] }
  const [run] = runs
  const ids = [id, signedIn, signIn?.['id'], ...emails.map((e) => e.id), contact?.['id'], run?.id] as string[]
  for (const route of Object.values(ROUTES)) {
    if (route === ROUTES.events) continue
    for (const one of route.includes(':id') ? ids : ['']) await ask('GET', routePath(route, { id: one, index: '0' }))
  }
  for (const [method, url, body] of [
    ['PATCH', ROUTES.mailSettings, { backfillDays: 7 }],
    ['PATCH', ROUTES.importanceSettings, { show: { automated: false } }],
    ['PATCH', routePath(ROUTES.mailbox, { id: signedIn }), { backfillDays: 90 }],
    ['PATCH', routePath(ROUTES.email, { id: statement }), { handled: true }],
    ['POST', routePath(ROUTES.emailCorrection, { id: statement }), { action: 'hide' }],
    ['POST', routePath(ROUTES.importUndo, { id: run?.id as string }), undefined],
    ['POST', routePath(ROUTES.emailStatementDismiss, { id: statement, index: '0' }), undefined],
    ['PATCH', routePath(ROUTES.contact, { id: contact?.['id'] as string }), { name: 'Claire' }],
    ['DELETE', routePath(ROUTES.contact, { id: contact?.['id'] as string }), undefined],
    ['POST', ROUTES.mailSync, undefined],
    ['POST', routePath(ROUTES.mailboxSync, { id }), undefined],
  ] as const) {
    await ask(method, url, body)
    expect(statuses.get(`${method} ${url}`), `${method} ${url}`).toBeLessThan(300)
  }
  // The routes really answered, rather than all being refused.
  for (const route of [ROUTES.mail, ROUTES.mailPresets, ROUTES.mailboxes, ROUTES.mailSettings, ROUTES.importanceSettings, ROUTES.contacts, ROUTES.imports]) {
    expect(statuses.get(`GET ${route}`), route).toBe(200)
  }
  expect(statuses.get(`GET ${routePath(ROUTES.email, { id: statement })}`)).toBe(200)

  // A sign-in that ends badly, another one cancelled, then both mailboxes removed.
  const failing = await ask('POST', ROUTES.mailSignIns, { provider: 'outlook', mailboxId: signedIn })
  await fetch(callbackUrl(failing?.['authorizeUrl'] as string, { code: 'fake-code-never-issued' }))
  microsoft.secrets.push('fake-code-never-issued')
  await vi.waitFor(async () => expect((await ask('GET', routePath(ROUTES.mailSignIn, { id: failing?.['id'] as string })))?.['state']).toBe('failed'), { interval: 5, timeout: 10_000 })
  const cancelled = await ask('POST', ROUTES.mailSignIns, { provider: 'outlook', mailboxId: signedIn })
  await ask('DELETE', routePath(ROUTES.mailSignIn, { id: cancelled?.['id'] as string }))
  for (const one of [id, signedIn]) await ask('DELETE', `${routePath(ROUTES.mailbox, { id: one })}?confirm=true`)
  await core.socket.flush(core)
  await core.close()

  const verifiers = microsoft.requests.flatMap((r) => r['code_verifier'] ?? [])
  expect(verifiers).not.toEqual([])
  expect(microsoft.secrets.some((s) => s.startsWith('fake-refresh'))).toBe(true)
  const seen = { answers: answers.join('\n'), events: JSON.stringify(core.socket.events), log: core.log.join('\n'), output: output.join('\n') }
  for (const secret of [TEST_PASSWORD, wrong, ...microsoft.secrets, ...verifiers]) {
    for (const shape of [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret), Buffer.from(secret).toString('base64').replace(/=+$/, '').slice(0, -1)]) {
      for (const [where, text] of Object.entries(seen)) expect(text.includes(shape), `${where} has a secret`).toBe(false)
    }
  }
  // The log and the events have no content either.
  expect(`${seen.log}\n${seen.events}\n${seen.output}`).not.toMatch(/secretword|riveline|claire|@atelier|supermarche/i)
})
