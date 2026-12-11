// User settings. With a core, the core owns the settings and this keeps a
// local copy in sync; without one (browser preview) localStorage is the only
// store. The copy is cached either way so the theme and language are right on
// the first frame. The connection itself is in ./connection.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_SETTINGS, SettingsSchema, type Settings, type SettingsPatch } from '@aide/shared'
import { useCore, useCoreEvent } from './coreContext'
import { i18n } from '../i18n'

interface SettingsContext {
  settings: Settings
  update: (patch: SettingsPatch) => void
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
  const { client, problems } = useCore()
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

  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useCoreEvent((event) => {
    if (!client) return
    if (event.type === 'hello') {
      // Fetched on every (re)connect: changes made while disconnected arrive no other way.
      const at = edits.current
      client
        .getSettings()
        .then((s) => {
          if (alive.current && quiet() && at === edits.current) setSettings(s)
        })
        .catch(problems.report)
    } else if (event.type === 'settings.changed' && quiet()) {
      setSettings(event.settings)
    }
  })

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
          problems.report(err)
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
      update: (patch) => {
        edits.current++
        setSettings((s) => ({ ...s, ...patch }))
        if (!client) return
        pending.current = { ...pending.current, ...patch }
        clearTimeout(timer.current)
        timer.current = setTimeout(flush, PATCH_DELAY)
      },
    }
  }, [settings, client, problems])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSettings(): SettingsContext {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSettings outside SettingsProvider')
  return v
}
