// The mail routes of the client, on answers recorded from a real core (testdata/mailRecorded.ts).
import { describe, expect, it, vi } from 'vitest'
import type { CsvPreviewRequest } from '@aide/shared'
import { createCoreClient, type CoreClient } from './core'
import { mailRecorded as recorded } from './testdata/mailRecorded'

const BASE = 'http://127.0.0.1:4100'
const endpoint = { apiBase: BASE, token: 's3cret' }
const id = '00000000-0000-4000-8000-000000000001'

/** A client whose core gives this answer, and the request it made. */
function core(status: number, body?: unknown) {
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(body === undefined ? null : JSON.stringify(body), { status }))
  const client = createCoreClient(endpoint, { fetch })
  const sent = () => {
    const [url, init] = fetch.mock.calls[0]
    return { method: init?.method ?? 'GET', path: String(url).replace(`${BASE}/v1`, ''), ...(init?.body !== undefined && { body: JSON.parse(String(init.body)) as unknown }) }
  }
  return { client, fetch, sent }
}

const form = { provider: 'gmail' as const, address: 'camille.roux@gmail.example', password: 'abcdabcdabcdabcd' }
const preview: CsvPreviewRequest = {
  profile: {
    version: 1,
    hasHeader: true,
    dateFormat: 'MM/DD/YYYY',
    decimalSeparator: '.',
    columns: { date: 'Transaction Date', description: ['Name'] },
    amount: { kind: 'signed', column: 'Amount', expenses: 'negative' },
  },
}

/** Each route: the call, the core's recorded answer, and the request expected. */
const ROUTES: [name: string, call: (c: CoreClient) => Promise<unknown>, status: number, answer: unknown, request: object][] = [
  ['getMail', (c) => c.getMail(), 200, recorded.overviewLive, { method: 'GET', path: '/mail' }],
  ['getMail, no mailbox', (c) => c.getMail(), 200, recorded.overviewSample, { method: 'GET', path: '/mail' }],
  ['syncMail', (c) => c.syncMail(), 204, undefined, { method: 'POST', path: '/mail/sync' }],
  ['getMailSettings', (c) => c.getMailSettings(), 200, recorded.mailSettings, { method: 'GET', path: '/settings/mail' }],
  ['patchMailSettings', (c) => c.patchMailSettings({ backfillDays: 90 }), 200, recorded.mailSettingsPatched, { method: 'PATCH', path: '/settings/mail', body: { backfillDays: 90 } }],
  ['getImportance', (c) => c.getImportance(), 200, recorded.importance, { method: 'GET', path: '/settings/importance' }],
  ['patchImportance', (c) => c.patchImportance({ show: { newsletter: true } }), 200, recorded.importancePatched, { method: 'PATCH', path: '/settings/importance', body: { show: { newsletter: true } } }],
  ['listMailPresets', (c) => c.listMailPresets(), 200, recorded.presets, { method: 'GET', path: '/mail/presets' }],
  ['listMailboxes', (c) => c.listMailboxes(), 200, recorded.mailboxes, { method: 'GET', path: '/mailboxes' }],
  ['addMailbox', (c) => c.addMailbox(form), 201, recorded.added, { method: 'POST', path: '/mailboxes', body: form }],
  ['patchMailbox', (c) => c.patchMailbox(id, { password: 'x' }), 200, recorded.added, { method: 'PATCH', path: `/mailboxes/${id}`, body: { password: 'x' } }],
  ['deleteMailbox', (c) => c.deleteMailbox(id), 200, recorded.deleted, { method: 'DELETE', path: `/mailboxes/${id}?confirm=true` }],
  ['syncMailbox', (c) => c.syncMailbox(id), 204, undefined, { method: 'POST', path: `/mailboxes/${id}/sync` }],
  ['startMailSignIn', (c) => c.startMailSignIn({ provider: 'outlook', mailboxId: id }), 201, recorded.signInWaiting, { method: 'POST', path: '/mail-sign-ins', body: { provider: 'outlook', mailboxId: id } }],
  ['getMailSignIn', (c) => c.getMailSignIn(id), 200, recorded.signInDone, { method: 'GET', path: `/mail-sign-ins/${id}` }],
  ['cancelMailSignIn', (c) => c.cancelMailSignIn(id), 200, recorded.signInCancelled, { method: 'DELETE', path: `/mail-sign-ins/${id}` }],
  ['listEmails', (c) => c.listEmails({ group: 'unsorted', status: 'open', limit: 2 }), 200, recorded.emailsPage, { method: 'GET', path: '/emails?group=unsorted&status=open&limit=2' }],
  ['listEmails, the last page', (c) => c.listEmails({ since: '2026-12-01T00:00:00.000Z', cursor: recorded.emailsPage.nextCursor }), 200, recorded.emailsLast, {
    method: 'GET',
    path: `/emails?${new URLSearchParams({ since: '2026-12-01T00:00:00.000Z', cursor: recorded.emailsPage.nextCursor })}`,
  }],
  ['getEmail', (c) => c.getEmail(id), 200, recorded.emailDetail, { method: 'GET', path: `/emails/${id}` }],
  ['setEmailHandled', (c) => c.setEmailHandled(id, true), 200, recorded.handled, { method: 'PATCH', path: `/emails/${id}`, body: { handled: true } }],
  ['correctEmail', (c) => c.correctEmail(id, 'show'), 200, recorded.corrected, { method: 'POST', path: `/emails/${id}/correction`, body: { action: 'show' } }],
  ['importStatement', (c) => c.importStatement(id, 2, { markAsBank: true }), 200, recorded.statementImported, { method: 'POST', path: `/emails/${id}/attachments/2/import`, body: { markAsBank: true } }],
  ['previewStatement', (c) => c.previewStatement(id, 0, preview), 200, recorded.statementPreview, { method: 'POST', path: `/emails/${id}/attachments/0/preview`, body: preview }],
  ['dismissStatement', (c) => c.dismissStatement(id, 0), 200, recorded.dismissed, { method: 'POST', path: `/emails/${id}/attachments/0/dismiss` }],
  ['listContacts', (c) => c.listContacts(), 200, recorded.contacts, { method: 'GET', path: '/contacts' }],
  ['listContacts, all', (c) => c.listContacts(true), 200, recorded.contacts, { method: 'GET', path: '/contacts?all=true' }],
  ['putContact', (c) => c.putContact({ sender: 'releves@banque-riveline.example', role: 'bank' }), 200, recorded.contact, { method: 'POST', path: '/contacts', body: { sender: 'releves@banque-riveline.example', role: 'bank' } }],
  ['patchContact', (c) => c.patchContact(id, { override: 'always-show' }), 200, recorded.contactPatched, { method: 'PATCH', path: `/contacts/${id}`, body: { override: 'always-show' } }],
  ['deleteContact', (c) => c.deleteContact(id), 204, undefined, { method: 'DELETE', path: `/contacts/${id}` }],
  ['listImports', (c) => c.listImports(), 200, recorded.imports, { method: 'GET', path: '/imports' }],
  ['undoImport', (c) => c.undoImport(id), 200, recorded.undone, { method: 'POST', path: `/imports/${id}/undo` }],
]

describe('mail routes', () => {
  it.each(ROUTES)('%s', async (_name, call, status, answer, request) => {
    const { client, fetch, sent } = core(status, answer)
    await expect(call(client)).resolves.toEqual(answer)
    expect(sent()).toEqual(request)
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer s3cret')
  })

  it.each(ROUTES)('%s refuses an answer outside the contract, and a refused token', async (_name, call) => {
    await expect(call(core(200, { surprise: true }).client)).rejects.toMatchObject({ code: 'invalid_response' })
    await expect(call(core(401, { error: { code: 'UNAUTHORIZED', message: 'Missing or invalid token' } }).client)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('names the email an import came from', async () => {
    const [run] = recorded.imports.items
    expect((await core(200, run).client.getImport(id)).email?.from.address).toBe('releves@banque-riveline.example')
  })

  it('refuses a mailbox that carries a password, and a sign-in page that is not Microsoft’s', async () => {
    await expect(core(201, { ...recorded.added, password: 'x' }).client.addMailbox(form)).rejects.toMatchObject({ code: 'invalid_response' })
    const elsewhere = { ...recorded.signInWaiting, authorizeUrl: 'https://login.microsoftonline.com.evil.example/common/oauth2/v2.0/authorize?a=b' }
    await expect(core(201, elsewhere).client.startMailSignIn({ provider: 'outlook', address: form.address })).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('gives up a connection test when asked, and says so rather than "unreachable"', async () => {
    const fetch = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))))
    const abort = new AbortController()
    const adding = createCoreClient(endpoint, { fetch }).addMailbox(form, abort.signal)
    abort.abort()
    const error = await adding.catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'aborted' })
    expect(String(error)).not.toContain(form.password)
  })
})
