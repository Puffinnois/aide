import { useEffect, useState } from 'react'
import { Bell, CandlestickChart, Inbox as InboxIcon, LayoutDashboard, Monitor, Moon, Sparkles, Sun, Wallet } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { CurrencySchema, LocaleSchema, type Theme } from '@aide/shared'
import { useStore } from './lib/store'
import { useSettings, type Connection } from './lib/settings'
import { toMajor, toMinor } from './lib/format'
import { LOCALES, MESSAGES } from './i18n'
import { Today } from './views/Today'
import { Inbox } from './views/Inbox'
import { Money } from './views/Money'
import { Reminders } from './views/Reminders'
import { Assistant } from './components/Assistant'

export type View = 'today' | 'inbox' | 'money' | 'reminders'

const CURRENCIES = ['EUR', 'USD', 'CAD', 'GBP']
const THEMES: Theme[] = ['dark', 'light', 'system']
const THEME_ICON = { dark: Moon, light: Sun, system: Monitor }
const THEME_KEY = { dark: 'prefs.themeDark', light: 'prefs.themeLight', system: 'prefs.themeSystem' } as const

export default function App() {
  const s = useStore()
  const { settings, update, connection } = useSettings()
  const { t } = useTranslation()
  const [view, setView] = useState<View>('today')
  const [emailId, setEmailId] = useState<string | null>(null)
  const [assistant, setAssistant] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setAssistant((v) => !v)
      }
      if (e.key === 'Escape') setAssistant(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openMail = s.important.filter((e) => !s.handled.includes(e.id)).length
  const openReminders = s.reminders.filter((r) => !r.done).length
  const nav = [
    { id: 'today' as const, label: t('nav.today'), icon: LayoutDashboard, badge: 0 },
    { id: 'inbox' as const, label: t('nav.inbox'), icon: InboxIcon, badge: openMail },
    { id: 'money' as const, label: t('nav.money'), icon: Wallet, badge: s.alerts.filter((a) => a.severity !== 'info').length },
    { id: 'reminders' as const, label: t('nav.reminders'), icon: Bell, badge: openReminders },
  ]

  const currency = settings.displayCurrency
  const currencies = CURRENCIES.includes(currency) ? CURRENCIES : [...CURRENCIES, currency]
  const nextTheme = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length]
  const ThemeIcon = THEME_ICON[settings.theme]
  const themeLabel = t('prefs.themeSwitch', { current: t(THEME_KEY[settings.theme]), next: t(THEME_KEY[nextTheme]) })

  return (
    <div className="shell">
      <nav className="side">
        <div className="brand">
          <span className="logo">A</span>
          <span>Aide</span>
        </div>

        <div className="nav">
          {nav.map((n) => (
            <button key={n.id} className={view === n.id ? 'on' : ''} onClick={() => setView(n.id)} aria-current={view === n.id}>
              <n.icon size={17} />
              <span>{n.label}</span>
              {n.badge > 0 && <em>{n.badge}</em>}
            </button>
          ))}
          <button disabled className="soon" title={t('nav.planned')}>
            <CandlestickChart size={17} />
            <span>{t('nav.markets')}</span>
            <em>{t('nav.soon')}</em>
          </button>
        </div>

        <div className="side-foot">
          <Sources connection={connection} />
          <div className="prefs">
            <label className="buffer" title={t('prefs.bufferHint')}>
              {t('prefs.buffer')}
              <input
                type="number"
                min={0}
                step={50}
                value={toMajor(settings.safetyBufferMinor, currency)}
                onChange={(e) => update({ safetyBufferMinor: toMinor(Math.max(0, Number(e.target.value) || 0), currency) })}
              />
            </label>
            <select
              value={currency}
              onChange={(e) => update({ displayCurrency: CurrencySchema.parse(e.target.value) })}
              aria-label={t('prefs.currency')}
            >
              {currencies.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select
              value={settings.locale}
              onChange={(e) => update({ locale: LocaleSchema.parse(e.target.value) })}
              aria-label={t('prefs.language')}
            >
              {LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>{MESSAGES[l].meta.nativeName}</option>
              ))}
            </select>
            <button className="icon-btn" onClick={() => update({ theme: nextTheme })} aria-label={themeLabel} title={themeLabel}>
              <ThemeIcon size={16} />
            </button>
          </div>
        </div>
      </nav>

      <main className="main" key={view}>
        {view === 'today' && (
          <Today
            go={setView}
            openEmail={(id) => {
              setEmailId(id)
              setView('inbox')
            }}
          />
        )}
        {view === 'inbox' && <Inbox selected={emailId} select={setEmailId} />}
        {view === 'money' && <Money />}
        {view === 'reminders' && <Reminders />}
      </main>

      <button className="ask" onClick={() => setAssistant(true)}>
        <Sparkles size={16} /> {t('assistant.open')} <kbd>Ctrl K</kbd>
      </button>
      <Assistant open={assistant} onClose={() => setAssistant(false)} />
    </div>
  )
}

function Sources({ connection }: { connection: Connection }) {
  const { t } = useTranslation()
  const core = coreLine(connection, t)
  const agent = connection.kind === 'connected' && connection.status.agent
  return (
    <div className="sources">
      <div className="sources-title">{t('sources.title')}</div>
      <div title={core.hint}><i className={`led ${core.live ? 'live' : 'off'}`} /> {t('sources.core')} <span>{core.text}</span></div>
      <div><i className="led sample" /> {t('sources.email')} <span>{t('sources.sample')}</span></div>
      <div><i className="led sample" /> {t('sources.bank')} <span>{t('sources.sample')}</span></div>
      <div><i className={`led ${agent ? 'live' : 'off'}`} /> {t('sources.agent')} <span>{t(agent ? 'sources.agentOn' : 'sources.agentOff')}</span></div>
    </div>
  )
}

function coreLine(c: Connection, t: TFunction): { live: boolean; text: string; hint?: string } {
  switch (c.kind) {
    case 'connected':
      return { live: true, text: t('sources.coreVersion', { version: c.status.version }) }
    case 'connecting':
      return { live: false, text: t('sources.coreConnecting') }
    case 'unreachable':
      return { live: false, text: t('sources.coreUnreachable'), hint: t('sources.coreUnreachableHint') }
    case 'none':
      return { live: false, text: t('sources.coreNone'), hint: t('sources.coreNoneHint') }
  }
}
