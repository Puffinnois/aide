import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Alert, Email, ForecastPoint, Recurring, Reminder, Rules, Txn } from './types'
import { buildAlerts, buildForecast, detectRecurring, monthlyBudget, type BudgetLine } from './finance'
import { SAMPLE_BALANCE, sampleTransactions } from './sampleBank'
import { DEFAULT_RULES, isImportant, sampleEmails } from './sampleMail'
import { inDays } from './dates'
import { useSettings } from './settings'
import { toMajor } from './format'

// Prototype state that has no core API yet. Settings live in ./settings.
interface Saved {
  rules: Rules
  reminders: Reminder[]
  dismissed: string[]
  handled: string[]
}

const KEY = 'aide.v1'

const initial: Saved = {
  rules: DEFAULT_RULES,
  reminders: [
    { id: 'r-seed-1', title: 'Renew passport (expires in March)', due: inDays(12), done: false },
    { id: 'r-seed-2', title: 'Book train tickets for the holidays', due: inDays(2), done: false },
  ],
  dismissed: [],
  handled: [],
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const saved: Partial<Saved> = JSON.parse(raw)
      return {
        rules: saved.rules ?? initial.rules,
        reminders: saved.reminders ?? initial.reminders,
        dismissed: saved.dismissed ?? initial.dismissed,
        handled: saved.handled ?? initial.handled,
      }
    }
  } catch {
    // unreadable storage: fall through to defaults
  }
  return initial
}

interface ReminderInput {
  title: string
  source?: string
  alertId?: string
}

interface Store extends Saved {
  /** Safety buffer in display units, from settings. */
  buffer: number
  txns: Txn[]
  balance: number
  recurring: Recurring[]
  forecast: ForecastPoint[]
  alerts: Alert[]
  /** Every sample alert, dismissed ones too: the Money view lists those to reopen them. */
  allAlerts: Alert[]
  budget: { lines: BudgetLine[]; income: number }
  emails: Email[]
  important: Email[]
  addReminder: (r: ReminderInput, dueInDays: number) => void
  addReminderOn: (r: ReminderInput, due: string) => void
  toggleReminder: (id: string) => void
  removeReminder: (id: string) => void
  dismissAlert: (id: string) => void
  restoreAlert: (id: string) => void
  markHandled: (id: string) => void
  setRules: (fn: (r: Rules) => Rules) => void
}

const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState<Saved>(load)
  const { settings } = useSettings()
  const buffer = toMajor(settings.safetyBufferMinor, settings.displayCurrency)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s))
    } catch {
      // storage unavailable: state just won't persist
    }
  }, [s])

  const txns = useMemo(sampleTransactions, [])
  const emails = useMemo(sampleEmails, [])
  const balance = SAMPLE_BALANCE
  const recurring = useMemo(() => detectRecurring(txns), [txns])
  const forecast = useMemo(() => buildForecast(txns, recurring, balance), [txns, recurring, balance])
  const allAlerts = useMemo(
    () => buildAlerts(txns, recurring, forecast, buffer),
    [txns, recurring, forecast, buffer],
  )
  const alerts = useMemo(() => allAlerts.filter((a) => !s.dismissed.includes(a.id)), [allAlerts, s.dismissed])
  const budget = useMemo(() => monthlyBudget(txns, recurring), [txns, recurring])
  const important = useMemo(
    () => emails.filter((e) => isImportant(e, s.rules)).sort((a, b) => a.hoursAgo - b.hoursAgo),
    [emails, s.rules],
  )

  const store = useMemo<Store>(() => {
    const addReminderOn = (r: ReminderInput, due: string) =>
      setS((p) => ({
        ...p,
        reminders: [...p.reminders, { ...r, id: `r-${Date.now()}-${p.reminders.length}`, due, done: false }],
      }))
    return {
      ...s,
      buffer,
      txns,
      balance,
      recurring,
      forecast,
      alerts,
      allAlerts,
      budget,
      emails,
      important,
      addReminderOn,
      addReminder: (r, dueInDays) => addReminderOn(r, inDays(dueInDays)),
      toggleReminder: (id) =>
        setS((p) => ({ ...p, reminders: p.reminders.map((r) => (r.id === id ? { ...r, done: !r.done } : r)) })),
      removeReminder: (id) => setS((p) => ({ ...p, reminders: p.reminders.filter((r) => r.id !== id) })),
      dismissAlert: (id) => setS((p) => ({ ...p, dismissed: [...p.dismissed, id] })),
      restoreAlert: (id) => setS((p) => ({ ...p, dismissed: p.dismissed.filter((d) => d !== id) })),
      markHandled: (id) =>
        setS((p) => ({
          ...p,
          handled: p.handled.includes(id) ? p.handled.filter((h) => h !== id) : [...p.handled, id],
        })),
      setRules: (fn) => setS((p) => ({ ...p, rules: fn(p.rules) })),
    }
  }, [s, buffer, txns, balance, recurring, forecast, alerts, allAlerts, budget, emails, important])

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}

export function useStore(): Store {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}
