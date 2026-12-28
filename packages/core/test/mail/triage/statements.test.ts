// Statements attached to emails: the scripted server, the sync, and the real importer.
import { readFileSync } from 'node:fs'
import { STATEMENT_ERRORS, type ImportResult } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { labelOf, looksLikeStatementFile } from '../../../src/mail/statements/index.js'
import { MAX_STATEMENT_BYTES } from '../../../src/money/parsers/common.js'
import { caCsv, ofx, unknownCsv } from '../../money/import/helpers.js'
import { startServer } from '../connector/helpers.js'
import type { ImapTestServer } from '../imap-server/index.js'
import { expectClean, MINUTE } from '../sync/helpers.js'
import { uuid } from '../helpers.js'
import { BANK, okValue, partsFetched, setup, wired, withFiles, type File, type Wired } from './helpers.js'

const ROWS = [
  { date: '2026-11-03', label: 'LOYER FICTIF', amount: '-800,00' },
  { date: '2026-11-12', label: 'SUPERMARCHE FICTIF', amount: '-42,10' },
  { date: '2026-11-28', label: 'SALAIRE FICTIF', amount: '2000,00' },
]
const STATEMENT: File = { name: 'Releve-2026-11.csv', bytes: caCsv(ROWS), type: 'text/csv' }
const UNKNOWN: File = { name: 'export.csv', bytes: unknownCsv(ROWS), type: 'text/csv' }
const NEXT_UNKNOWN: File = { name: 'export-2.csv', bytes: unknownCsv([{ date: '2026-12-02', label: 'LOYER FICTIF', amount: '-800,00' }]) }
const PDF: File = { name: 'conditions.pdf', bytes: '%PDF-1.7 \u0000 fake', type: 'application/pdf' }
const recent = { receivedAt: new Date('2026-12-20T08:00:00Z') }

const rule = (w: Wired, sender = BANK) => okValue(w.mail.setRule({ sender, role: 'bank' }))
const settledState = (w: Wired, id: string, index = 0) => {
  const s = w.attachment(id, index)
  return s && `${s.state}${s.error === null ? '' : ` ${s.error}`}`
}
const succeeded = (w: Wired) => w.runs().filter((r) => r.status === 'succeeded')

/** Adds a message once the client is back in IDLE: the scripted server tells it of nothing in between. */
async function arrives(server: ImapTestServer, raw: string): Promise<number> {
  await server.untilIdle()
  return server.add(raw, recent)
}

/** A synced mailbox, the bank known unless `bank` is false, then a message with these files. */
async function received(files: File[], { bank = true, server }: { bank?: boolean; server?: ImapTestServer } = {}) {
  const imap = server ?? (await startServer())
  const w = wired()
  const mailboxId = w.addMailbox(imap)
  w.start()
  if (bank) rule(w)
  await w.settled(mailboxId, imap)
  const uid = await arrives(imap, withFiles(files))
  await w.until(() => w.emails.count() === 1)
  const id = w.only()
  /** Until the first attachment is in this state. */
  const reach = (state: string, index = 0) => w.until(() => settledState(w, id, index) === state)
  return { w, server: imap, mailboxId, id, uid, reach }
}

describe('which attachments may be a statement', () => {
  it.each([
    // name, type, from a bank, from anyone
    ['r.csv', 'text/csv', true, true],
    ['R.OFX', 'application/octet-stream', true, true],
    ['r.qfx', 'x/y', true, true],
    ['r.qbo', 'x/y', true, true],
    ['r.qif', 'x/y', true, true],
    ['r.csv', 'application/pdf', true, true],
    ['camt.xml', 'application/xml', true, false],
    ['r.txt', 'text/plain', true, false],
    ['r.pdf', 'text/csv', false, false],
    ['r.csv.exe', 'text/csv', false, false],
    ['.hidden.csv', 'text/csv', false, false],
    ['r.xlsx', 'application/x-ofx', false, false],
    ['Relevé nov. 2026', 'text/csv', true, true],
    ['releve', 'application/pdf', false, false],
    [null, 'application/x-ofx', true, true],
    [null, 'application/octet-stream', false, false],
  ])('%s, %s', (name, type, bank, anyone) => {
    const a = { part: '2', name, type, size: 10 }
    expect([looksLikeStatementFile(a, true), looksLikeStatementFile(a, false)]).toEqual([bank, anyone])
    expect(looksLikeStatementFile({ ...a, part: null }, true)).toBe(false)
  })

  it('refuses by its listed size what the importer would refuse, and leaves another sender’s alone', () => {
    const s = setup()
    s.mail.setRule({ sender: BANK, role: 'bank' })
    const file = (size: number) => ({ part: '2', name: 'r.ofx', type: 'x/y', size })
    const attachments = [file(MAX_STATEMENT_BYTES + 2), file(MAX_STATEMENT_BYTES + 3)]
    const states = (id: string) => s.emails.get(id)?.attachments.map((a) => a.statement && `${a.statement.state} ${a.statement.error}`)
    expect(states(s.from(BANK, { attachments }))).toEqual(['pending null', 'failed file-too-large'])
    expect(states(s.from('a@b.example', { attachments }))).toEqual(['offered null', null])
  })

  it('makes a label of any name', () => {
    expect(labelOf('../../etc/r.csv')).toBe('r.csv')
    expect(labelOf('C:\\Users\\r\u202evsc.\u0000csv')).toBe('rvsc.csv')
    expect(labelOf('a/')).toBeUndefined()
    expect(labelOf(null)).toBeUndefined()
  })
})

describe('from a bank', () => {
  it('is imported by itself, once, with the email as its source, and nothing else is fetched', async () => {
    const { w, server, id, mailboxId, reach } = await received([PDF, STATEMENT])
    await reach('imported', 1)
    expect(w.transactions()).toBe(3)
    const [run] = w.runs()
    expect(run).toMatchObject({ source: 'email', filename: 'Releve-2026-11.csv', status: 'succeeded', newCount: 3 })
    expect(w.attachment(id, 1)).toEqual({ state: 'imported', importRunId: run?.id, error: null })
    expect(w.attachment(id, 0)).toBeNull()
    expect(w.emails.sourcesOf([run?.id as string])).toEqual([{ importRunId: run?.id, emailId: id, from: { name: 'Banque Riveline', address: BANK } }])
    expect(w.moneyEvents.map((e) => e.type)).toEqual(expect.arrayContaining(['import.finished', 'transactions.changed', 'accounts.changed']))
    expect(w.moneyEvents[0]).toMatchObject({ import: { source: 'email', status: 'imported', newCount: 3 } })
    expect(w.events).toContainEqual({ type: 'mail.changed', mailboxIds: [mailboxId] })
    expect(w.emails.get(id)?.triage).toMatchObject({ group: 'important', reason: 'sender-bank' })

    // The other attachment is never asked for, not even when someone insists.
    expect(await w.mail.importStatement(id, 0)).toMatchObject({ reason: 'not-allowed' })
    expect(await w.mail.importStatement(id, 0, { markAsBank: true })).toMatchObject({ reason: 'not-allowed' })
    expect(await w.mail.importStatement(id, 1)).toMatchObject({ reason: 'not-allowed' })
    expect(new Set(partsFetched(server))).toEqual(new Set(['3']))
    expectClean(w, server)
    expect(w.log.join('\n')).not.toMatch(/releve|riveline|loyer/i)
  })

  it('is not imported again by a poll, another UID validity, or the mailbox added again', async () => {
    const { w, server, id, mailboxId, reach } = await received([STATEMENT])
    await reach('imported')
    await server.untilIdle()
    w.time.advance(15 * MINUTE)
    server.resetUids(2000)
    server.dropAll()
    await w.untilState(mailboxId, 'cannot-connect')
    w.time.advance(10_000)
    await w.settled(mailboxId, server)
    expect(w.attachment(id)?.state).toBe('imported')
    const fetched = partsFetched(server).length
    expect(fetched).toBe(1)

    await w.sync.remove(mailboxId)
    w.mailboxes.delete(mailboxId)
    const again = w.addMailbox(server)
    w.sync.restart(again)
    await w.until(() => w.emails.count() === 1 && settledState(w, w.only()) === 'imported')
    expect(w.attachment(w.only())?.importRunId).toBe(w.runs()[0]?.id)
    expect([w.runs().length, w.transactions()]).toEqual([1, 3])
  })

  it('is imported once whatever the moment of a stop, on the old UIDs or new ones', async () => {
    /** A first sync with the statement in the inbox, until `cut` is over; then another start to the end. */
    const stopped = async (cut: (w: Wired, server: ImapTestServer) => Promise<void>, renumber: boolean) => {
      const server = await startServer()
      const w = wired()
      const mailboxId = w.addMailbox(server)
      server.add(withFiles([STATEMENT]), recent)
      w.start()
      rule(w)
      await cut(w, server)
      const [commands, events] = [server.commands.length, w.events.length]
      await w.stop()
      if (renumber) server.resetUids(2000, 7)
      w.start()
      await w.settled(mailboxId, server)
      await w.until(() => settledState(w, w.only()) === 'imported')
      expect([succeeded(w).length, w.runs().length, w.transactions(), w.emails.count()]).toEqual([1, 1, 3, 1])
      expect(w.attachment(w.only())?.importRunId).toBe(w.runs()[0]?.id)
      await w.stop()
      return { commands, events }
    }
    /** How many commands and events there are varies by one or two with who is first: past the last, the cut is at the end. */
    const finished = async (w: Wired, server: ImapTestServer) => {
      await w.until(() => w.emails.count() === 1 && settledState(w, w.only()) === 'imported')
      await server.untilIdle()
    }
    const { commands, events } = await stopped(finished, false)
    expect(commands).toBeGreaterThan(8)
    expect(events).toBeGreaterThan(5)
    for (const renumber of [false, true]) {
      for (let n = 1; n <= commands; n++) {
        await stopped((w, server) => Promise.race([server.until(() => server.commands.length >= n), finished(w, server)]), renumber)
      }
      for (let n = 1; n <= events; n++) {
        await stopped(async (w, server) => {
          const cut = new Promise<void>((resolve) => {
            let count = 0
            // Inside whatever sent the event, the import included.
            w.hooks.onEvent = () => void (++count === n && resolve(w.stop()))
          })
          await Promise.race([cut, finished(w, server)])
          delete w.hooks.onEvent
        }, renumber)
      }
    }
  }, 60_000)

  it('is imported whole or not at all: a failure in the middle leaves it pending', async () => {
    const server = await startServer()
    const w = wired()
    const mailboxId = w.addMailbox(server)
    server.add(withFiles([STATEMENT]), recent)
    w.start()
    rule(w)
    // Sent once the rows are written.
    let failures = 1
    w.hooks.onMoneyEvent = (e) => {
      if (e.type === 'transactions.changed' && failures-- > 0) throw new Error('Secretword')
    }
    await w.settled(mailboxId, server)
    await w.until(() => w.log.some((l) => l.includes('import failed (Error)')))
    expect([settledState(w, w.only()), w.runs(), w.transactions()]).toEqual(['pending', [], 0])
    await server.untilIdle()
    w.time.advance(15 * MINUTE)
    await w.until(() => settledState(w, w.only()) === 'imported')
    expect([w.runs().length, w.transactions()]).toEqual([1, 3])
    expectClean(w, server)
  })

  it('is not imported when the same file came through a folder, nor the other way round', async () => {
    const server = await startServer()
    const w = wired()
    const mailboxId = w.addMailbox(server)
    w.start()
    rule(w)
    const first = w.money.importFile(STATEMENT.bytes as Uint8Array, { source: 'watched-folder', filename: 'folder.csv' }) as Extract<ImportResult, { status: 'imported' }>
    server.add(withFiles([STATEMENT, { ...STATEMENT, name: 'other.csv', bytes: caCsv(ROWS.slice(0, 1), '00000000009') }]), recent)
    await w.settled(mailboxId, server)
    const id = await w.until(() => settledState(w, w.only(), 1) === 'imported').then(w.only)
    expect(w.attachment(id)).toEqual({ state: 'imported', importRunId: first.run.id, error: null })
    // The folder is where it came from: the history does not name the email.
    expect(w.emails.sourcesOf([first.run.id])).toEqual([])
    expect(w.runs()).toHaveLength(2)

    const again = w.money.importFile(caCsv(ROWS.slice(0, 1), '00000000009'), { source: 'watched-folder' })
    expect(again).toMatchObject({ status: 'imported', run: { newCount: 0, knownCount: 1 } })
    expect(w.transactions()).toBe(4)
  })

  it('offers it when the sender is no longer a bank by the time it is fetched', async () => {
    const server = await startServer()
    const w = wired()
    const mailboxId = w.addMailbox(server)
    server.add(withFiles([STATEMENT]), recent)
    w.start()
    const contact = rule(w)
    w.hooks.onEvent = (e) => void (e.type === 'mail.synced' && w.mail.removeContact(contact.id))
    await w.settled(mailboxId, server)
    expect(settledState(w, w.only())).toBe('offered')
    expect([partsFetched(server), w.runs()]).toEqual([[], []])
  })
})

describe('from anyone else', () => {
  it('is offered, not fetched, and imported on a click', async () => {
    const { w, server, id } = await received([PDF, STATEMENT, { name: 'camt.xml', bytes: '<a/>' }], { bank: false })
    await server.untilIdle()
    expect([0, 1, 2].map((i) => settledState(w, id, i))).toEqual([null, 'offered', null])
    expect(partsFetched(server)).toEqual([])

    const result = okValue(await w.mail.importStatement(id, 1))
    expect(result).toMatchObject({ status: 'imported', run: { source: 'email', newCount: 3 } })
    expect(settledState(w, id, 1)).toBe('imported')
    expect(w.contacts.list()).toEqual([])
    expect(new Set(partsFetched(server))).toEqual(new Set(['3']))
  })

  it('marks the sender as a bank with the import: its later statements come by themselves, its earlier ones stay offered', async () => {
    const { w, server, id } = await received([STATEMENT, { name: 'camt.xml', bytes: '<a/>' }], { bank: false })
    const earlier = await arrives(server, withFiles([{ ...STATEMENT, bytes: caCsv(ROWS, '00000000002') }], { id: 'st-0' }))
    await w.until(() => w.emails.count() === 2)
    const other = w.db.prepare('SELECT id FROM emails WHERE uid = ?').pluck().get(earlier) as string

    expect(okValue(await w.mail.importStatement(id, 0, { markAsBank: true })).status).toBe('imported')
    expect(w.contacts.list()).toMatchObject([{ value: BANK, role: 'bank', name: 'Banque Riveline' }])
    expect(w.feedback.list()).toMatchObject([{ action: 'mark-bank', emailId: id, before: { group: 'unsorted' } }])
    // What only a bank sends is now offered too.
    expect(settledState(w, id, 1)).toBe('offered')
    expect(settledState(w, other)).toBe('offered')
    await arrives(server, withFiles([{ ...STATEMENT, bytes: caCsv(ROWS, '00000000003') }], { id: 'st-2' }))
    await w.until(() => succeeded(w).length === 2)
    expect(settledState(w, other)).toBe('offered')
  })

  it('can be put aside, and still be imported later', async () => {
    const { w, id } = await received([STATEMENT, PDF], { bank: false })
    w.events.length = 0
    expect(okValue(w.mail.dismissStatement(id, 0)).attachments[0]?.statement?.state).toBe('dismissed')
    okValue(w.mail.dismissStatement(id, 0))
    expect(w.events.filter((e) => e.type === 'mail.changed')).toHaveLength(1)
    expect(w.mail.dismissStatement(id, 1)).toMatchObject({ reason: 'not-allowed' })
    expect(w.mail.dismissStatement(id, 9)).toMatchObject({ reason: 'not-found' })
    expect(w.mail.dismissStatement(uuid(), 0)).toMatchObject({ reason: 'not-found' })
    expect(okValue(await w.mail.importStatement(id, 0)).status).toBe('imported')
    expect(w.mail.dismissStatement(id, 0)).toMatchObject({ reason: 'not-allowed' })
  })

  it('answers with the first import when the file is already there', async () => {
    const { w, id } = await received([STATEMENT], { bank: false })
    const upload = w.money.importFile(STATEMENT.bytes as Uint8Array, { source: 'upload' }) as Extract<ImportResult, { status: 'imported' }>
    expect(okValue(await w.mail.importStatement(id, 0))).toMatchObject({ status: 'imported', run: { id: upload.run.id }, accounts: [] })
    expect(w.attachment(id)?.importRunId).toBe(upload.run.id)
    expect(w.runs()).toHaveLength(1)
  })
})

describe('that needs an answer', () => {
  const profileOf = (result: ImportResult) => (result as Extract<ImportResult, { status: 'needs-profile' }>).inference.profile
  const answer = (result: ImportResult) => ({ profile: { profile: profileOf(result), name: 'Riveline' }, currency: 'EUR' })

  it('waits for the column check, is previewed and imported with the answers, and not asked for again', async () => {
    const { w, server, id, reach } = await received([UNKNOWN])
    await reach('needs-answer')
    const [run] = w.runs()
    expect(run).toMatchObject({ status: 'needs-profile', source: 'email' })
    expect(w.attachment(id)?.importRunId).toBe(run?.id)

    // Asked what is missing: the same question, no second run, nothing fetched again.
    const asked = okValue(await w.mail.importStatement(id, 0))
    expect(asked).toMatchObject({ status: 'needs-profile', run: { id: run?.id } })
    const preview = okValue(await w.mail.previewStatement(id, 0, { profile: profileOf(asked), currency: 'EUR' }))
    expect(JSON.stringify(preview)).toContain('SALAIRE FICTIF')
    // Answers that do not fit leave the question open.
    expect(okValue(await w.mail.importStatement(id, 0, { answers: { ...answer(asked), accountId: uuid() } })).status).toBe('failed')
    expect(settledState(w, id)).toBe('needs-answer')

    expect(okValue(await w.mail.importStatement(id, 0, { answers: answer(asked) }))).toMatchObject({ status: 'imported', run: { newCount: 3 } })
    expect(settledState(w, id)).toBe('imported')
    expect(partsFetched(server)).toHaveLength(1)

    // The bank's next file of that layout asks nothing.
    await arrives(server, withFiles([NEXT_UNKNOWN], { id: 'st-2' }))
    await w.until(() => w.transactions() === 4)
  })

  it('is fetched again after a restart, and by itself once a profile reads it', async () => {
    const { w, server, id, mailboxId, reach } = await received([UNKNOWN, NEXT_UNKNOWN])
    await reach('needs-answer', 1)
    await w.stop()
    w.start()
    await w.settled(mailboxId, server)
    expect(partsFetched(server)).toHaveLength(2)
    const asked = okValue(await w.mail.importStatement(id, 0))
    expect(partsFetched(server)).toHaveLength(3)
    okValue(await w.mail.importStatement(id, 0, { answers: answer(asked) }))
    await reach('imported', 1)
    expect(w.transactions()).toBe(4)
  })

  it('is done when the same bytes are imported through an upload', async () => {
    const { w, id, reach } = await received([UNKNOWN])
    await reach('needs-answer')
    const asked = w.money.importFile(UNKNOWN.bytes as Uint8Array, { source: 'upload' })
    const upload = w.money.importFile(UNKNOWN.bytes as Uint8Array, { source: 'upload', answers: answer(asked) }) as Extract<ImportResult, { status: 'imported' }>
    await reach('imported')
    expect(w.attachment(id)?.importRunId).toBe(upload.run.id)
    expect(w.transactions()).toBe(3)
  })

  it('asks the currency of a QIF file, which writes no run', async () => {
    const qif = '!Type:Bank\nD28/11/2026\nT-42.10\nPSUPERMARCHE FICTIF\n^\n'
    const { w, id, reach } = await received([{ name: 'r.qif', bytes: qif }])
    await reach('needs-answer')
    expect([w.attachment(id)?.importRunId, w.runs()]).toEqual([null, []])
    expect(okValue(await w.mail.importStatement(id, 0))).toMatchObject({ status: 'needs-input', needs: ['currency'] })
    expect(okValue(await w.mail.importStatement(id, 0, { answers: { currency: 'EUR' } })).status).toBe('imported')
  })
})

describe('that is refused', () => {
  const entities = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><Document>&b;</Document>`
  it.each<[string, File, string]>([
    ['a PDF called a CSV', { ...PDF, name: 'releve.csv' }, 'format-unknown'],
    ['a program called an OFX file', { name: 'r.ofx', bytes: 'MZ\u0000\u0001\u0002' }, 'format-unknown'],
    ['nothing at all', { name: 'r.csv', bytes: '' }, 'file-empty'],
    ['a broken OFX file', { name: 'r.ofx', bytes: 'OFXHEADER:100\n\n<OFX><BANKMSGSRSV1></OFX>' }, 'ofx-no-statement'],
    ['a table with no amounts', { name: 'contacts.csv', bytes: 'Nom,Ville\nClaire,Lyon\nAnne,Nantes\n' }, 'csv-no-data'],
    ['an XML bomb', { name: 'camt.xml', bytes: entities }, 'format-unknown'],
    ['a CSV of a million empty fields', { name: 'r.csv', bytes: `Date;Montant\n${';'.repeat(1_000_000)}\n` }, 'csv-no-data'],
    ['a name that is a path', { name: '../../../etc/cron.d/r.csv', bytes: 'x,y' }, 'csv-no-data'],
  ])('%s', async (_, file, code) => {
    const { w, server, id } = await received([file])
    await w.until(() => ['failed', 'imported', 'needs-answer'].includes(w.attachment(id)?.state ?? ''))
    expect(settledState(w, id)).toBe(`failed ${code}`)
    const [run] = w.runs()
    expect(run).toMatchObject({ status: 'failed', source: 'email', error: { code } })
    expect(run?.filename).toBe(file.name.split('/').at(-1))
    expect(w.attachment(id)?.importRunId).toBe(run?.id)
    expect(w.transactions()).toBe(0)
    expectClean(w, server)
    expect(okValue(w.mail.dismissStatement(id, 0)).attachments[0]?.statement).toMatchObject({ state: 'dismissed', error: null })
  })

  it('has a code for each refusal of its own', () => {
    expect(STATEMENT_ERRORS).toEqual(['file-too-large', 'attachment-changed', 'download-failed'])
  })

  it('when the server has something else than what was listed', async () => {
    const { w, id } = await received([STATEMENT], { bank: false })
    w.db.prepare(`UPDATE email_attachments SET size = size + 1`).run()
    expect(await w.mail.importStatement(id, 0)).toEqual({ ok: false, reason: 'refused', error: 'attachment-changed' })
    expect(settledState(w, id)).toBe('failed attachment-changed')
    w.db.prepare(`UPDATE email_attachments SET size = ?`).run(MAX_STATEMENT_BYTES + 3)
    expect(await w.mail.importStatement(id, 0)).toEqual({ ok: false, reason: 'refused', error: 'file-too-large' })
    expect(w.runs()).toEqual([])
  })
})

describe('that cannot be fetched', () => {
  /** The next fetches, once the message is stored, answer this. */
  const scripted = async (script: Parameters<ImapTestServer['script']>[1], times: number) => {
    const server = await startServer()
    const w = wired()
    const mailboxId = w.addMailbox(server)
    w.start()
    rule(w)
    await w.settled(mailboxId, server)
    w.hooks.onEvent = (e) => void (e.type === 'mail.synced' && server.script('UID FETCH', script, times))
    server.add(withFiles([STATEMENT]), recent)
    await w.until(() => w.emails.count() === 1)
    const refused = (n: number) => w.until(() => w.log.filter((l) => l.includes('attachment failed')).length >= n)
    return { w, server, mailboxId, refused }
  }

  it('is tried again when the mailbox is next up to date', async () => {
    const { w, server, refused } = await scripted({ reply: 'NO Not now' }, 1)
    await refused(1)
    await server.untilIdle()
    expect(settledState(w, w.only())).toBe('pending')
    w.time.advance(15 * MINUTE)
    await w.until(() => settledState(w, w.only()) === 'imported')
    expect(w.runs()).toHaveLength(1)
  })

  it('is tried again after a lost connection', async () => {
    const { w, mailboxId } = await scripted({ drop: true }, 1)
    await w.untilState(mailboxId, 'cannot-connect')
    expect(settledState(w, w.only())).toBe('pending')
    // Nobody waits for a connection that is not there.
    expect(await w.mail.importStatement(w.only(), 0)).toEqual({ ok: false, reason: 'unavailable', code: 'unreachable' })
    w.time.advance(10_000)
    await w.until(() => settledState(w, w.only()) === 'imported')
    expect(w.runs()).toHaveLength(1)
  })

  it('is given up after three tries, and a click tries again', async () => {
    const { w, server, refused } = await scripted({ reply: 'NO Not now' }, 3)
    for (let n = 1; n < 3; n++) {
      await refused(n)
      await server.untilIdle()
      w.time.advance(15 * MINUTE)
    }
    await w.until(() => settledState(w, w.only()) === 'failed download-failed')
    expect(okValue(await w.mail.importStatement(w.only(), 0)).status).toBe('imported')
  })

  it('says so when the email has left the inbox', async () => {
    const { w, server, id, uid } = await received([STATEMENT], { bank: false })
    server.expunge(uid)
    await w.until(() => w.emails.get(id)?.status === 'gone')
    expect(await w.mail.importStatement(id, 0)).toEqual({ ok: false, reason: 'gone' })
    expect(await w.mail.importStatement(uuid(), 0)).toEqual({ ok: false, reason: 'not-found' })
    expect(settledState(w, id)).toBe('offered')
  })
})

describe('whose import is undone', () => {
  it('is offered again, comes back on a click, and never by itself', async () => {
    const { w, server, id, mailboxId, reach } = await received([STATEMENT])
    await reach('imported')
    w.events.length = 0
    const undone = okValue(w.money.undoImport(w.runs()[0]?.id as string))
    expect(undone.undoneAt).toBe(w.time.now())
    expect(w.transactions()).toBe(0)
    expect(w.attachment(id)).toEqual({ state: 'offered', importRunId: null, error: null })
    expect(w.events).toEqual([{ type: 'mail.changed', mailboxIds: [mailboxId] }])

    await w.stop()
    w.start()
    await w.settled(mailboxId, server)
    // The same statement in another email of the bank.
    await arrives(server, withFiles([STATEMENT], { id: 'st-2' }))
    await w.until(() => w.emails.count() === 2)
    const second = w.db.prepare('SELECT id FROM emails WHERE id <> ?').pluck().get(id) as string
    await w.until(() => settledState(w, second) === 'offered')
    expect([w.transactions(), w.runs().length]).toEqual([0, 1])

    expect(okValue(await w.mail.importStatement(id, 0))).toMatchObject({ status: 'imported', run: { newCount: 3 } })
    expect([w.transactions(), settledState(w, id)]).toEqual([3, 'imported'])
  })
})

it('imports an OFX file as the folder would, with its account', async () => {
  const bytes = ofx({ org: 'RIVELINE', statements: [{ acctId: '00000004417', currency: 'EUR', rows: [{ date: '2026-11-28', amount: '-42.10', name: 'SUPERMARCHE', fitid: 'A1' }] }] })
  const { w, reach } = await received([{ name: 'Statement.ofx', bytes }])
  await reach('imported')
  expect(w.money.accountSummaries()).toMatchObject([{ numberEnding: '4417', transactionCount: 1 }])
})

it('writes no file and puts no path together', () => {
  for (const file of ['service.ts', 'candidate.ts']) {
    const source = readFileSync(new URL(`../../../src/mail/statements/${file}`, import.meta.url), 'utf8')
    expect(source, file).not.toMatch(/node:fs|\bjoin\(|writeFile/)
  }
})
