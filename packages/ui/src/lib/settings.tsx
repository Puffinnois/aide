// User settings and the core connection. With a core, the core owns the
// settings and this keeps a local copy in sync; without one (browser preview)
// localStorage is the only store. The copy is cached either way so the theme
// and language are right on the first frame.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_SETTINGS, SettingsSchema, type Settings, type SettingsPatch, type Status } from '@aide/shared'
import { createCoreClient, resolveEndpoint, type CoreClient } from './core'
import { i18n } from '../i18n'

export type Connection =
  | { kind: 'none' }
  | { kind: 'connecting' }
  | { kind: 'connected'; status: Status }
  | { kind: 'unreachable' }

interface SettingsContext {
  settings: Settings
  update: (patch: SettingsPatch) => void
  connection: Connection
}

const KEY = 'aide.settings'
const PATCH_DELAY = 300

function loadCached(): Settings {
  try {
    const parsed = SettingsSchema.safeParse(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
    if (parsed.success) return parsed.data
  } catch {
    // unreadable storage: fall through to defaults
  }
  return DEFAULT_SETTINGS
}

function useSystemDark(): boolean {
  const query = '(prefers-color-scheme: dark)'
  const [dark, setDark] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return dark
}

const Ctx = createContext<SettingsContext | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(loadCached)
  const [client] = useState<CoreClient | null>(() => {
    const endpoint = resolveEndpoint()
    return endpoint ? createCoreClient(endpoint) : null
  })
  const [connection, setConnection] = useState<Connection>(client ? { kind: 'connecting' } : { kind: 'none' })
  const systemDark = useSystemDark()

  // Local edits win over anything the core sends until they are saved:
  // `pending` holds unsent changes, `edits` counts local changes so a stale
  // PATCH response or event cannot overwrite a newer one.
  const pending = useRef<SettingsPatch>({})
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const edits = useRef(0)
  const inFlight = useRef(0)
  const quiet = () => timer.current === undefined && inFlight.current === 0

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
      // storage unavailable: settings just won't persist locally
    }
  }, [settings])

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme
  }, [settings.theme, systemDark])

  useLayoutEffect(() => {
    document.documentElement.lang = settings.locale
    if (i18n.language !== settings.locale) void i18n.changeLanguage(settings.locale)
  }, [settings.locale])

  useEffect(() => {
    if (!client) return
    let alive = true
    const unsubscribe = client.subscribe({
      onEvent: (event) => {
        if (event.type === 'hello') {
          setConnection({ kind: 'connected', status: event.status })
          // Fetched on every (re)connect: changes made while disconnected arrive no other way.
          const at = edits.current
          client
            .getSettings()
            .then((s) => {
              if (alive && quiet() && at === edits.current) setSettings(s)
            })
            .catch((err: unknown) => console.warn('aide: could not load settings from core', err))
        } else if (event.type === 'settings.changed' && quiet()) {
          setSettings(event.settings)
        }
      },
      onState: (state) => {
        if (state === 'closed') setConnection({ kind: 'unreachable' })
      },
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [client])

  const value = useMemo<SettingsContext>(() => {
    const flush = () => {
      timer.current = undefined
      if (!client) return
      const patch = pending.current
      pending.current = {}
      const at = edits.current
      inFlight.current++
      client
        .patchSettings(patch)
        .then((s) => {
          if (at === edits.current) setSettings(s)
        })
        .catch((err: unknown) => {
          console.warn('aide: could not save settings to core', err)
          return client.getSettings().then((s) => {
            if (at === edits.current) setSettings(s)
          })
        })
        .catch(() => {
          // core unreachable: the next `hello` resynchronises
        })
        .finally(() => inFlight.current--)
    }
    return {
      settings,
      connection,
      update: (patch) => {
        edits.current++
        setSettings((s) => ({ ...s, ...patch }))
        if (!client) return
        pending.current = { ...pending.current, ...patch }
        clearTimeout(timer.current)
        timer.current = setTimeout(flush, PATCH_DELAY)
      },
    }
  }, [settings, connection, client])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSettings(): SettingsContext {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSettings outside SettingsProvider')
  return v
}
