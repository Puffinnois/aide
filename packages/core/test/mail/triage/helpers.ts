import type { CoreEvent, ImportRun } from '@aide/shared'
import { expect } from 'vitest'
import { MailService } from '../../../src/mail/service.js'
import type { NewEmail } from '../../../src/mail/stores/index.js'
import type { MailSync } from '../../../src/mail/sync/index.js'
import { loadShippedProfiles, repositoryProfilesDir, syncShippedProfiles } from '../../../src/money/profiles/index.js'
import { MoneyService } from '../../../src/money/service.js'
import { newEmail, newMailbox, T0 } from '../helpers.js'
import type { ImapTestServer } from '../imap-server/index.js'
import { NOW, setup as syncSetup } from '../sync/helpers.js'
import { mailStores } from '../helpers.js'

/** Triage and the user's actions over a database, with no server. */
export function setup() {
  const stores = mailStores()
  const events: CoreEvent[] = []
  const log: string[] = []
  const clock = { now: () => NOW, today: () => NOW.slice(0, 10) }
  const emit = (event: CoreEvent) => void events.push(event)
  const money = new MoneyService(stores.db, { clock, settings: () => ({ safetyBufferMinor: 0, displayCurrency: 'EUR' }), emit, log: (line) => void log.push(line) })
  const mail = new MailService({ db: stores.db, stores, money, clock, emit, log: (line) => void log.push(line), withConnection: () => Promise.reject(new Error('No server here')) })
  const mailbox = stores.mailboxes.create(newMailbox(), T0)
  /** Stores an email as the sync does. */
  const store = (fields: Partial<NewEmail> = {}, mailboxId = mailbox.id): string => {
    const id = stores.emails.insert(newEmail(mailboxId, fields), T0)
    mail.onStored([id])
    return id
  }
  const from = (address: string, fields: Partial<NewEmail> = {}) => store({ from: { name: 'Someone', address }, ...fields })
  const triageOf = (id: string) => {
    const t = stores.emails.get(id)?.triage
    return `${t?.group} ${t?.reason}`
  }
  return { ...stores, money, mail, mailbox, events, log, store, from, triageOf }
}

/** The sync of a scripted server with the services over it, as startCore puts them together. */
export function wired() {
  const s = syncSetup()
  let money: MoneyService
  let mail: MailService
  let sync: MailSync
  const moneyEvents: CoreEvent[] = []
  const hooks: typeof s.hooks & { onMoneyEvent?: (event: CoreEvent) => void } = s.hooks
  /** Starts the services and the sync, as a start of the core does. */
  const start = () => {
    money = new MoneyService(s.db, {
      clock: s.time,
      settings: () => ({ safetyBufferMinor: 0, displayCurrency: 'EUR' }),
      emit: (event) => {
        moneyEvents.push(event)
        hooks.onMoneyEvent?.(event)
        s.changed()
      },
      log: (line) => void s.log.push(line),
    })
    syncShippedProfiles(money.stores.bankProfiles, loadShippedProfiles(repositoryProfilesDir()).profiles, T0)
    const made: MailService = new MailService({
      db: s.db,
      stores: s,
      money,
      clock: s.time,
      withConnection: (id, borrow) => sync.withConnection(id, borrow),
      emit: (event) => {
        s.events.push(event)
        s.hooks.onEvent?.(event)
        s.changed()
      },
      log: (line) => {
        s.log.push(line)
        s.changed()
      },
    })
    mail = made
    sync = s.make({ onStored: made.onStored, follow: made })
    made.start()
    sync.start()
  }
  const stop = async () => void (await Promise.all([mail.stop(), sync.stop()]))

  const attachment = (emailId: string, index = 0) => s.emails.get(emailId)?.attachments[index]?.statement
  const only = () => s.db.prepare('SELECT id FROM emails').pluck().get() as string
  const runs = (): ImportRun[] => money.stores.importRuns.list()
  const transactions = () => s.db.prepare('SELECT count(*) FROM transactions').pluck().get() as number
  return {
    ...s, hooks, start, stop, moneyEvents, attachment, only, runs, transactions,
    get money() { return money },
    get mail() { return mail },
    get sync() { return sync },
  }
}

export type Wired = ReturnType<typeof wired>

export const BANK = 'releves@banque-riveline.example'

export interface File {
  name: string
  bytes: Uint8Array | string
  type?: string
}

/** A message with files attached, in base64. Its words can be looked for in a log. */
export function withFiles(files: File[], { from = BANK, id = 'st-1' }: { from?: string; id?: string } = {}): string {
  const lines = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\n')
  return [
    `Message-ID: <${id}@banque-riveline.example>`,
    'Date: Thu, 10 Dec 2026 08:00:00 +0000',
    `From: Banque Riveline <${from}>`,
    'To: camille@atelier.example',
    'Subject: Secretword statement',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary=b',
    '',
    '--b',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Secretword text',
    ...files.flatMap(({ name, bytes, type = 'application/octet-stream' }) => [
      '--b',
      `Content-Type: ${type}`,
      `Content-Disposition: attachment; filename="${name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      lines(bytes),
    ]),
    '--b--',
    '',
  ].join('\n')
}

/** The body parts asked for, other than the texts: "2" for the first attachment. */
export const partsFetched = (server: ImapTestServer): string[] =>
  server.commands.filter((c) => c.name === 'UID FETCH').flatMap((c) => [...c.args.matchAll(/BODY\.PEEK\[([\d.]+)\]/g)].map((m) => m[1] as string)).filter((p) => p !== '1')

export function okValue<T>(outcome: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!outcome.ok) expect.fail(`refused: ${JSON.stringify(outcome)}`)
  return outcome.value
}
