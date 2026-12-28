// Fills the sample state of ./store from local storage and the sample data.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { buildAlerts, buildForecast, detectRecurring, monthlyBudget } from './finance'
import { SAMPLE_BALANCE, sampleTransactions } from './sampleBank'
import { inDays } from './dates'
import { useSettings } from './settings'
import { toMajor } from './format'
import { readSaved, StoreContext, type ReminderInput, type Saved, type Store } from './store'

const KEY = 'aide.v1'

const initial: Saved = {
  reminders: [
    { id: 'r-seed-1', title: 'Renew passport (expires in March)', due: inDays(12), done: false },
    { id: 'r-seed-2', title: 'Book train tickets for the holidays', due: inDays(2), done: false },
  ],
  dismissed: [],
}

function load(): Saved {
  try {
    return readSaved(localStorage.getItem(KEY), initial)
  } catch {
    return initial // storage unavailable
  }
}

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

  const txns = useMemo(() => sampleTransactions(), [])
  const balance = SAMPLE_BALANCE
  const recurring = useMemo(() => detectRecurring(txns), [txns])
  const forecast = useMemo(() => buildForecast(txns, recurring, balance), [txns, recurring, balance])
  const allAlerts = useMemo(
    () => buildAlerts(txns, recurring, forecast, buffer),
    [txns, recurring, forecast, buffer],
  )
  const alerts = useMemo(() => allAlerts.filter((a) => !s.dismissed.includes(a.id)), [allAlerts, s.dismissed])
  const budget = useMemo(() => monthlyBudget(txns, recurring), [txns, recurring])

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
      addReminderOn,
      addReminder: (r, dueInDays) => addReminderOn(r, inDays(dueInDays)),
      toggleReminder: (id) =>
        setS((p) => ({ ...p, reminders: p.reminders.map((r) => (r.id === id ? { ...r, done: !r.done } : r)) })),
      removeReminder: (id) => setS((p) => ({ ...p, reminders: p.reminders.filter((r) => r.id !== id) })),
      dismissAlert: (id) => setS((p) => ({ ...p, dismissed: [...p.dismissed, id] })),
      restoreAlert: (id) => setS((p) => ({ ...p, dismissed: p.dismissed.filter((d) => d !== id) })),
    }
  }, [s, buffer, txns, balance, recurring, forecast, alerts, allAlerts, budget])

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
