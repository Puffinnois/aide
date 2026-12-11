// The core connection: one client, one event stream. Events update the connection state, refresh
// the query cache (events.ts) and reach any other listener (the settings sync) through
// useCoreEvent. Without a core (browser preview) there is no client and everything stays sample.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import type { CoreClient } from './core'
import { applyEvent } from './events'
import type { ProblemStore } from './problems'
import { CoreContext, type Connection, type CoreContextValue, type CoreListener } from './coreContext'

export function CoreProvider({
  client,
  queryClient,
  problems,
  children,
}: {
  client: CoreClient | null
  queryClient: QueryClient
  problems: ProblemStore
  children: ReactNode
}) {
  const [connection, setConnection] = useState<Connection>(client ? { kind: 'connecting' } : { kind: 'none' })
  const listeners = useRef(new Set<CoreListener>())
  const listen = useCallback((listener: CoreListener) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  useEffect(() => {
    if (!client) return
    return client.subscribe({
      onEvent: (event) => {
        if (event.type === 'hello' || event.type === 'status.changed') {
          setConnection({ kind: 'connected', status: event.status })
          problems.clear()
        }
        applyEvent(queryClient, event)
        for (const l of listeners.current) l(event)
      },
      onState: (state) => {
        if (state === 'closed') setConnection({ kind: 'unreachable' })
      },
    })
  }, [client, queryClient, problems])

  const value = useMemo<CoreContextValue>(
    () => ({
      client,
      connection,
      problems,
      listen,
    }),
    [client, connection, problems, listen],
  )

  return (
    <CoreContext.Provider value={value}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </CoreContext.Provider>
  )
}
