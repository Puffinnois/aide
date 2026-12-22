// The sync of a mailbox signed in with Microsoft.
import type { CoreEvent } from '@aide/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { MailSync } from '../../../src/mail/sync/index.js'
import { setup as signInSetup } from '../connector/oauth/helpers.js'
import { FakeTime, fill, message, MINUTE } from './helpers.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function outlook() {
  const time = new FakeTime()
  const events: CoreEvent[] = []
  let sync: MailSync
  const s = await signInSetup({ clock: time, onSignedIn: (id) => sync.restart(id) })
  sync = new MailSync({
    db: s.db,
    stores: s,
    connect: (mailbox, options) => s.connect(mailbox, options),
    clock: time,
    timers: time,
    random: () => 0,
    emit: (event) => void events.push(event),
    log: (line) => void s.log.push(line),
  })
  cleanups.push(() => sync.stop())
  const status = (id: string) => s.mailboxes.get(id)?.status
  const stored = () => s.db.prepare('SELECT count(*) FROM emails WHERE gone_at IS NULL').pluck().get()
  /** The server hears of everything the sync does before it is idle. */
  const idle = async (connection: number) => {
    await s.imap.until(() => s.imap.commands.some((c) => c.connection === connection && c.name === 'IDLE'))
  }
  return { ...s, time, events, sync, status, stored, idle }
}

describe('an Outlook mailbox', () => {
  it('syncs once signed in, and goes on with a new token when the one it had expires', async () => {
    const o = await outlook()
    fill(o.imap, 3)
    const id = await o.signIn()
    await o.idle(2)
    expect(o.status(id)?.state).toBe('up-to-date')
    expect(o.stored()).toBe(3)
    expect(o.microsoft.requests).toHaveLength(1)

    // Microsoft's server ends the session when the token runs out, and takes that token no more.
    o.time.advance(61 * MINUTE)
    o.microsoft.accessTokens.clear()
    o.imap.dropAll()
    await o.imap.until(() => o.imap.openConnections === 0)
    o.imap.add(message('later'))
    while (o.status(id)?.state !== 'cannot-connect') await new Promise((resolve) => setImmediate(resolve))
    o.time.advance(15 * MINUTE)
    await o.idle(3)
    expect(o.stored()).toBe(4)
    expect(o.microsoft.requests.map((r) => r.grant_type)).toEqual(['authorization_code', 'refresh_token'])

    // Taken back early: refused by the mail server, refreshed, and accepted, without a wait.
    o.microsoft.accessTokens.clear()
    o.sync.restart(id)
    await o.idle(5)
    expect(o.status(id)?.state).toBe('up-to-date')
    expect(o.microsoft.requests).toHaveLength(3)
    o.expectNoSecret(o.events)
  })

  it('needs a sign-in once the access is revoked, keeps its mail, and starts again after it', async () => {
    const o = await outlook()
    fill(o.imap, 3)
    const id = o.signedInBefore()
    o.sync.start()
    await o.idle(1)
    expect(o.stored()).toBe(3)

    o.microsoft.revoke()
    o.microsoft.accessTokens.clear()
    o.sync.restart(id)
    while (o.status(id)?.state !== 'sign-in-needed') await new Promise((resolve) => setImmediate(resolve))
    expect(o.status(id)).toMatchObject({ error: 'sign-in-expired', lastSyncedAt: o.time.now() })
    expect(o.stored()).toBe(3)
    expect(o.time.waits).toEqual([])
    const requests = o.microsoft.requests.length
    o.time.advance(24 * 60 * MINUTE)
    expect(o.microsoft.requests).toHaveLength(requests)

    o.imap.add(message('meanwhile'))
    const { id: signIn, authorizeUrl } = await o.signIns.start({ mailboxId: id })
    await fetch(o.microsoft.authorize(authorizeUrl))
    expect(await o.ended(signIn)).toMatchObject({ state: 'done', mailboxId: id })
    await o.imap.until(() => o.imap.commands.at(-1)?.name === 'IDLE')
    expect(o.status(id)?.state).toBe('up-to-date')
    expect(o.stored()).toBe(4)
    o.expectNoSecret(o.events)
  })
})
