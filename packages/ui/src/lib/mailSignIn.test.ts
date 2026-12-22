import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MailSignInSchema, type MailSignIn } from '@aide/shared'
import { CoreError } from './core'
import { outcomeOf, POLL_MS, waitingText, watchSignIn } from './mailSignIn'
import { mailRecorded } from './testdata/mailRecorded'

const waiting = MailSignInSchema.parse(mailRecorded.signInWaiting)
const cancelled = MailSignInSchema.parse(mailRecorded.signInCancelled)
const done = MailSignInSchema.parse(mailRecorded.signInDone)

/** A core that gives these answers in turn, the last one for ever. */
function answers(...list: (MailSignIn | CoreError)[]) {
  const getMailSignIn = vi.fn(async (_id: string) => {
    const next = list.length > 1 ? list.shift() : list[0]
    if (next instanceof CoreError) throw next
    return next as MailSignIn
  })
  return { getMailSignIn }
}

describe('watching an Outlook sign-in', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const watch = async (client: ReturnType<typeof answers>, polls: number, signal = new AbortController().signal) => {
    const outcome = watchSignIn(client, waiting.id, signal)
    await vi.advanceTimersByTimeAsync(polls * POLL_MS)
    return outcome
  }

  it('asks until it ends, then stops', async () => {
    const client = answers(waiting, waiting, done)
    expect(await watch(client, 3)).toEqual({ kind: 'done', mailboxId: done.state === 'done' ? done.mailboxId : '' })
    await vi.advanceTimersByTimeAsync(10 * POLL_MS)
    expect(client.getMailSignIn).toHaveBeenCalledTimes(3)
    expect(client.getMailSignIn).toHaveBeenCalledWith(waiting.id)
  })

  it('gives the reason of a failure', async () => {
    expect(await watch(answers(cancelled), 1)).toEqual({ kind: 'failed', problem: 'cancelled' })
    expect(await watch(answers({ id: waiting.id, state: 'failed', error: 'timed-out' }), 1)).toEqual({ kind: 'failed', problem: 'timed-out' })
  })

  it('waits for a core that does not answer, and knows one that restarted', async () => {
    const down = new CoreError('unreachable', 'x')
    expect(await watch(answers(down, down, done), 3)).toMatchObject({ kind: 'done' })
    expect(await watch(answers(down, new CoreError('NOT_FOUND', 'x')), 2)).toEqual({ kind: 'failed', problem: 'sign-in-lost' })
    expect(await watch(answers(new CoreError('UNAUTHORIZED', 'x')), 1)).toEqual({ kind: 'failed', problem: 'unknown' })
  })

  it('stops at once when it is given up', async () => {
    const client = answers(waiting)
    const abort = new AbortController()
    const outcome = watchSignIn(client, waiting.id, abort.signal)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    abort.abort()
    expect(await outcome).toBeNull()
    await vi.advanceTimersByTimeAsync(10 * POLL_MS)
    expect(client.getMailSignIn).toHaveBeenCalledTimes(1)
  })
})

it('says what to do for a page that opened, did not, or is for the user to open', () => {
  expect(outcomeOf(waiting)).toBeNull()
  expect(new Set([waitingText(true), waitingText(false), waitingText(null)]).size).toBe(3)
})
