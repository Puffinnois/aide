// The one place the interface keeps what is wrong with the core connection. Queries, mutations
// and the settings sync report here; <CoreProblem> shows the latest as a sentence through i18n.
import { CoreError } from './core'

/**
 * auth: the core refused the token. schema: the core answered something the contract does not
 * allow (usually a core and an interface of different versions). unreachable: no answer at all.
 * failed: the core answered with another error.
 */
export type ProblemKind = 'auth' | 'schema' | 'unreachable' | 'failed'

export interface Problem {
  kind: ProblemKind
  /** The core's error code, for the log and the "details" line; never shown alone. */
  code: string
}

export function classify(err: unknown): Problem {
  if (!(err instanceof CoreError)) return { kind: 'failed', code: 'unknown' }
  switch (err.code) {
    case 'UNAUTHORIZED':
    case 'BAD_HOST':
    case 'http_401':
    case 'http_403':
      return { kind: 'auth', code: err.code }
    case 'invalid_response':
      return { kind: 'schema', code: err.code }
    case 'unreachable':
      return { kind: 'unreachable', code: err.code }
    default:
      return { kind: 'failed', code: err.code }
  }
}

/** Whether trying again can help: not for a refused token or a contract mismatch. */
export function isRetryable(err: unknown): boolean {
  const { kind } = classify(err)
  return kind === 'unreachable'
}

export class ProblemStore {
  private problem: Problem | null = null
  private readonly listeners = new Set<() => void>()

  get = (): Problem | null => this.problem

  report = (err: unknown): void => {
    const next = classify(err)
    console.warn('aide: core request failed', err)
    if (this.problem?.kind === next.kind && this.problem.code === next.code) return
    this.problem = next
    this.emit()
  }

  /** A request succeeded: whatever was wrong is no longer true. */
  clear = (): void => {
    if (this.problem === null) return
    this.problem = null
    this.emit()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit() {
    for (const l of this.listeners) l()
  }
}
