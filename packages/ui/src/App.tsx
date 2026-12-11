import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, Command, Inbox as InboxIcon, LayoutDashboard, Settings as SettingsIcon, Sparkles, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { I18nProvider } from 'react-aria-components'
import { useStore } from './lib/store'
import { useSettings } from './lib/settings'
import { useMoneyMode } from './lib/moneyMode'
import { useAccounts, useAlerts } from './lib/queries'
import { MONEY_ALERT_PARAMS, useLabelledAccounts } from './lib/moneyData'
import { openAlertCount } from './lib/todayModel'
import type { CommandContext } from './lib/commands'
import type { Go, Intent, View } from './lib/navigation'
import { Today } from './views/Today'
import { Inbox } from './views/Inbox'
import { Money } from './views/Money'
import { Reminders } from './views/Reminders'
import { Accounts } from './views/Accounts'
import { Settings } from './views/Settings'
import { Assistant } from './components/Assistant'
import { CommandPalette } from './components/CommandPalette'
import { ImportProvider } from './components/import/ImportProvider'
import { MoneyModeProvider } from './components/MoneyModeProvider'
import { useImporter } from './lib/importer'
import { CoreProblem } from './components/CoreProblem'
import { UpdateCard } from './components/UpdateCard'
import { useUpdate } from './lib/update'
import { Button } from './components/ui/Button'
import { Toasts } from './components/ui/Toast'

export type { View }

export default function App() {
  return (
    <MoneyModeProvider>
      <Shell />
    </MoneyModeProvider>
  )
}

function Shell() {
  const s = useStore()
  const { settings, update } = useSettings()
  const { mode } = useMoneyMode()
  const { t } = useTranslation()
  const [view, setView] = useState<View>('today')
  const [intent, setIntent] = useState<Intent | null>(null)
  // Bumped on every navigation: a view opened twice with different intents starts afresh.
  const [visit, setVisit] = useState(0)
  const [emailId, setEmailId] = useState<string | null>(null)
  const [assistant, setAssistant] = useState(false)
  const [palette, setPalette] = useState(false)
  const appUpdate = useUpdate()

  const go = useCallback<Go>((next, nextIntent) => {
    setView(next)
    setIntent(nextIntent ?? null)
    setVisit((v) => v + 1)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setAssistant(false)
        setPalette((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const commandContext = useMemo<CommandContext>(
    () => ({ go, openAssistant: () => setAssistant(true), settings, update, t }),
    [go, settings, update, t],
  )
  const shortcut = isMac() ? '⌘ K' : 'Ctrl K'

  // The Money badge counts the open alerts Money lists: the core's on live data, the sample's otherwise.
  const liveAlerts = useAlerts(MONEY_ALERT_PARAMS)
  const moneyBadge = mode === 'live' ? openAlertCount(liveAlerts.data?.items ?? []) : mode === 'sample' ? s.alerts.length : 0
  const openMail = s.important.filter((e) => !s.handled.includes(e.id)).length
  const openReminders = s.reminders.filter((r) => !r.done).length
  const nav = [
    { id: 'today' as const, label: t('nav.today'), icon: LayoutDashboard, badge: 0 },
    { id: 'inbox' as const, label: t('nav.inbox'), icon: InboxIcon, badge: openMail, note: t('nav.sampleNote') },
    { id: 'money' as const, label: t('nav.money'), icon: Wallet, badge: moneyBadge },
    { id: 'reminders' as const, label: t('nav.reminders'), icon: Bell, badge: openReminders },
    { id: 'settings' as const, label: t('nav.settings'), icon: SettingsIcon, badge: 0 },
  ]
  // Accounts is part of Money: the Money item stays lit there.
  const lit: View = view === 'accounts' ? 'money' : view

  return (
    <I18nProvider locale={settings.locale}>
      <ImportProvider onSeeMoney={() => go('money')}>
        <div className="shell">
          <nav className="side" aria-label={t('nav.label')}>
            <div className="brand">
              <span className="logo" aria-hidden>A</span>
              <span>Aide</span>
            </div>

            <div className="nav">
              {nav.map((n) => (
                <button key={n.id} className={lit === n.id ? 'on' : ''} onClick={() => go(n.id)} aria-current={lit === n.id ? 'page' : undefined}>
                  <n.icon size={17} aria-hidden />
                  <span>
                    {n.label}
                    {n.note && <small className="nav-note"> · {n.note}</small>}
                  </span>
                  {n.badge > 0 && <em>{n.badge}</em>}
                </button>
              ))}
            </div>

            <div className="side-foot">
              <UpdateCard card={appUpdate.card} onInstall={appUpdate.install} />
              <Button variant="ghost" className="palette-open" onPress={() => setPalette(true)} aria-keyshortcuts="Control+K Meta+K">
                {t('palette.open')} <kbd>{shortcut}</kbd>
              </Button>
            </div>
          </nav>

          <main className="main">
            <Button variant="secondary" icon className="palette-fab" onPress={() => setPalette(true)} aria-label={t('palette.open')}>
              <Command size={16} aria-hidden />
            </Button>
            {/* The sidebar's foot is hidden at narrow widths: the card shows above the view instead. */}
            <UpdateCard card={appUpdate.card} onInstall={appUpdate.install} className="narrow-only" />
            {/* While the core stops for the update, its going away is expected, not a problem. */}
            <div className="problem-slot">{appUpdate.card.kind !== 'installing' && <CoreProblem />}</div>
            <div className="view-slot" key={`${view}-${visit}`}>
              {view === 'today' && (
                <Today
                  go={go}
                  openEmail={(id) => {
                    setEmailId(id)
                    go('inbox')
                  }}
                />
              )}
              {view === 'inbox' && <Inbox selected={emailId} select={setEmailId} />}
              {view === 'money' && <Money go={go} intent={intent} />}
              {view === 'reminders' && <Reminders />}
              {view === 'accounts' && <Accounts go={go} intent={intent} />}
              {view === 'settings' && <Settings intent={intent} />}
            </div>
          </main>

          <button className="ask" onClick={() => setAssistant(true)}>
            <Sparkles size={16} aria-hidden /> {t('assistant.open')}
          </button>
          <Assistant open={assistant} onOpenChange={setAssistant} />
          <AppPalette open={palette} onOpenChange={setPalette} context={commandContext} />
          <Toasts />
        </div>
      </ImportProvider>
    </I18nProvider>
  )
}

/** The palette with the commands that need the import flow (under ImportProvider) and the live accounts. */
function AppPalette({ open, onOpenChange, context }: { open: boolean; onOpenChange: (open: boolean) => void; context: CommandContext }) {
  const importer = useImporter()
  const accounts = useLabelledAccounts(useAccounts().data)
  const items = accounts?.items
  const full = useMemo<CommandContext>(() => ({ ...context, importer, ...(items && { accounts: items }) }), [context, importer, items])
  return <CommandPalette open={open} onOpenChange={onOpenChange} context={full} />
}

function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent)
}
