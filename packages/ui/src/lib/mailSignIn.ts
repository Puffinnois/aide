// The Outlook sign-in as the interface sees it: the core gives a page to open, the shell opens it
// in the system's browser, and the core is asked how it goes until it ends. No event tells.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AideBridge, MailSignIn, MailSignInStart } from '@aide/shared'
import { CoreError, type CoreClient } from './core'
import { useCore } from './coreContext'
import { mailProblem, type MailProblem } from './mailboxModel'
import { mailKeys } from './queryKeys'

export const POLL_MS = 1500

/** What becomes of a sign-in, however it ends. */
export type SignInOutcome = { kind: 'done'; mailboxId: string } | { kind: 'failed'; problem: MailProblem }

export function outcomeOf(signIn: MailSignIn): SignInOutcome | null {
  switch (signIn.state) {
    case 'waiting':
      return null
    case 'done':
      return { kind: 'done', mailboxId: signIn.mailboxId }
    case 'failed':
      return { kind: 'failed', problem: signIn.error }
  }
}

/**
 * Asks until the sign-in ends; null once `signal` is aborted. A core that does not answer is asked
 * again, since the user may be in the middle of signing in; one that no longer knows the sign-in
 * has restarted, and its listener is gone.
 */
export async function watchSignIn(client: Pick<CoreClient, 'getMailSignIn'>, id: string, signal: AbortSignal, pollMs = POLL_MS): Promise<SignInOutcome | null> {
  while (!signal.aborted) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, pollMs)
      signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
    })
    if (signal.aborted) return null
    try {
      const outcome = outcomeOf(await client.getMailSignIn(id))
      if (signal.aborted) return null
      if (outcome) return outcome
    } catch (err) {
      if (signal.aborted) return null
      if (err instanceof CoreError && err.code === 'unreachable') continue
      return { kind: 'failed', problem: err instanceof CoreError && err.code === 'NOT_FOUND' ? 'sign-in-lost' : (mailProblem(err) ?? 'unknown') }
    }
  }
  return null
}

export type SignInState =
  | { kind: 'idle' }
  | { kind: 'starting' }
  /** `opened`: the shell opened the page. Null in a browser, where the user follows a link instead. */
  | { kind: 'waiting'; id: string; authorizeUrl: string; opened: boolean | null }
  | SignInOutcome

export type SignInWaitingState = Extract<SignInState, { kind: 'waiting' }>

/** What to do meanwhile: the page is open, it is not, or it is for the user to open. */
export const waitingText = (opened: SignInWaitingState['opened']) =>
  opened === null ? 'mailboxes.outlook.follow' : opened ? 'mailboxes.outlook.opened' : 'mailboxes.outlook.notOpened'

export interface OutlookSignIn {
  state: SignInState
  start: (target: { address: string } | { mailboxId: string }) => void
  openAgain: () => void
  /** Ends the wait. The state is `done` all the same when the sign-in had just ended well. */
  cancel: () => void
  /** Back to `idle`, giving up what is under way: the dialog closed. */
  reset: () => void
}

type Bridge = Pick<AideBridge, 'openMailSignIn'>

export function useOutlookSignIn(bridge: Bridge | undefined = globalThis.window?.aide): OutlookSignIn {
  const { client } = useCore()
  const qc = useQueryClient()
  const [state, setState] = useState<SignInState>({ kind: 'idle' })
  /** The sign-in under way; replaced or aborted, its answers no longer count. */
  const run = useRef<{ abort: AbortController; id: string | null } | null>(null)

  const giveUp = useCallback(() => {
    const current = run.current
    run.current = null
    current?.abort.abort()
    // The core would wait ten minutes otherwise. Nobody is left to tell of a failure.
    if (current?.id) client?.cancelMailSignIn(current.id).catch(() => undefined)
  }, [client])
  // Leaving the view gives it up too.
  useEffect(() => giveUp, [giveUp])

  const open = useCallback(
    async (id: string): Promise<boolean | null> => {
      if (!bridge?.openMailSignIn) return null
      return bridge.openMailSignIn(id).catch(() => false)
    },
    [bridge],
  )

  const finish = useCallback(
    (outcome: SignInOutcome) => {
      run.current = null
      if (outcome.kind === 'done') {
        void qc.invalidateQueries({ queryKey: mailKeys.mailboxes() })
        void qc.invalidateQueries({ queryKey: mailKeys.overview() })
      }
      setState(outcome)
    },
    [qc],
  )

  const start = useCallback(
    (target: { address: string } | { mailboxId: string }) => {
      if (!client) return setState({ kind: 'failed', problem: 'service-unreachable' })
      giveUp()
      const mine = { abort: new AbortController(), id: null as string | null }
      run.current = mine
      setState({ kind: 'starting' })
      const go = async () => {
        const body: MailSignInStart = { provider: 'outlook', ...target }
        const signIn = await client.startMailSignIn(body)
        if (mine.abort.signal.aborted) {
          await client.cancelMailSignIn(signIn.id)
          return
        }
        mine.id = signIn.id
        if (signIn.state !== 'waiting') return finish(outcomeOf(signIn) ?? { kind: 'failed', problem: 'unknown' })
        const { id, authorizeUrl } = signIn
        setState({ kind: 'waiting', id, authorizeUrl, opened: bridge?.openMailSignIn ? true : null })
        void open(id).then((opened) => {
          if (!mine.abort.signal.aborted) setState((s) => (s.kind === 'waiting' && s.id === id ? { ...s, opened } : s))
        })
        const outcome = await watchSignIn(client, id, mine.abort.signal)
        if (outcome && run.current === mine) finish(outcome)
      }
      go().catch((err: unknown) => {
        if (run.current === mine) finish({ kind: 'failed', problem: mailProblem(err) ?? 'unknown' })
      })
    },
    [client, bridge, open, giveUp, finish],
  )

  const openAgain = useCallback(() => {
    const id = run.current?.id
    if (!id) return
    void open(id).then((opened) => setState((s) => (s.kind === 'waiting' && s.id === id ? { ...s, opened } : s)))
  }, [open])

  const cancel = useCallback(() => {
    const current = run.current
    run.current = null
    current?.abort.abort()
    setState({ kind: 'idle' })
    if (!client || !current?.id) return
    client.cancelMailSignIn(current.id).then(
      (signIn) => {
        // It ended well just before: the mailbox is there, so say so, unless another one started.
        const outcome = outcomeOf(signIn)
        if (outcome?.kind === 'done' && run.current === null) finish(outcome)
      },
      () => undefined,
    )
  }, [client, finish])

  const reset = useCallback(() => {
    giveUp()
    setState({ kind: 'idle' })
  }, [giveUp])

  return useMemo(() => ({ state, start, openAgain, cancel, reset }), [state, start, openAgain, cancel, reset])
}
