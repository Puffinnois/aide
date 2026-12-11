// The prototype's sample state (reminders, mail rules, sample bank data), for the views that have
// no core API yet. StoreProvider fills it; settings live in ./settings.
import { createContext, useContext } from 'react'
import type { Alert, Email, ForecastPoint, Recurring, Reminder, Rules, Txn } from './types'
import type { BudgetLine } from './finance'

export interface Saved {
  rules: Rules
  reminders: Reminder[]
  dismissed: string[]
  handled: string[]
}

export interface ReminderInput {
  title: string
  source?: string
  alertId?: string
}

export interface Store extends Saved {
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

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const v = useContext(StoreContext)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}
