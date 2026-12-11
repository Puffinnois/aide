// The core connection's shared state: the client, the connection, the problem store and the
// event fan-out. CoreProvider (./connection) fills it; these hooks read it.
import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import type { CoreEvent, Status } from '@aide/shared'
import type { CoreClient } from './core'
import type { Problem, ProblemStore } from './problems'

export type Connection =
  | { kind: 'none' }
  | { kind: 'connecting' }
  | { kind: 'connected'; status: Status }
  | { kind: 'unreachable' }

export type CoreListener = (event: CoreEvent) => void

export interface CoreContextValue {
  client: CoreClient | null
  connection: Connection
  problems: ProblemStore
  listen: (listener: CoreListener) => () => void
}

export const CoreContext = createContext<CoreContextValue | null>(null)

export function useCore(): CoreContextValue {
  const v = useContext(CoreContext)
  if (!v) throw new Error('useCore outside CoreProvider')
  return v
}

/** Calls `handler` for every core event. The latest handler is used; it need not be memoised. */
export function useCoreEvent(handler: CoreListener): void {
  const { listen } = useCore()
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => listen((e) => latest.current(e)), [listen])
}

/** True when the core holds real accounts: the money views read the core, not the sample store. */
export function useLiveData(): boolean {
  const { client, connection } = useCore()
  return client !== null && connection.kind === 'connected' && connection.status.dataMode === 'live'
}

/** What is wrong with the core right now, if anything: a lost connection first, then the last failed request. */
export function useCoreProblem(): Problem | null {
  const { connection, problems } = useCore()
  const reported = useSyncExternalStore(problems.subscribe, problems.get)
  if (connection.kind === 'unreachable') return { kind: 'unreachable', code: 'socket_closed' }
  return reported
}
