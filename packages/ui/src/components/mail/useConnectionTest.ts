import { useCallback, useEffect, useRef, useState } from 'react'
import { mailProblem, type MailProblem } from '../../lib/mailboxModel'

/**
 * One request that connects to a mail server, which can take 30 s. Cancelling it, or closing what
 * asked for it, aborts the request, and the core then saves nothing.
 */
export function useConnectionTest() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MailProblem | null>(null)
  const current = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    current.current?.abort()
    current.current = null
    setBusy(false)
  }, [])
  useEffect(() => () => current.current?.abort(), [])

  const run = useCallback(<T>(request: (signal: AbortSignal) => Promise<T>, then: (value: T) => void) => {
    current.current?.abort()
    const mine = new AbortController()
    current.current = mine
    setBusy(true)
    setProblem(null)
    request(mine.signal).then(
      (value) => {
        if (current.current !== mine) return
        current.current = null
        setBusy(false)
        then(value)
      },
      (err: unknown) => {
        if (current.current !== mine) return
        current.current = null
        setBusy(false)
        setProblem(mailProblem(err))
      },
    )
  }, [])

  return { busy, problem, run, cancel, clear: useCallback(() => setProblem(null), []) }
}
