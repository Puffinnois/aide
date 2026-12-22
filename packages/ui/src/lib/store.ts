// The prototype's sample state (reminders, sample bank data), for the views that have
// no core API yet. StoreProvider fills it; settings live in ./settings.
import { createContext, useContext } from 'react'
import type { Alert, ForecastPoint, Recurring, Reminder, Txn } from './types'
import type { BudgetLine } from './finance'

/** What of it is kept in this browser's storage. */
export interface Saved {
  reminders: Reminder[]
  /** Sample alerts the user dismissed. */
  dismissed: string[]
}

/**
 * The stored state. Of an earlier version's, which also held the prototype's handled emails and
 * importance rules, only what is still used is read, and the next save drops the rest: mail lives
 * in the core now.
 */
export function readSaved(raw: string | null, initial: Saved): Saved {
  if (raw === null) return initial
  try {
    const saved = JSON.parse(raw) as Partial<Saved> | null
    return { reminders: saved?.reminders ?? initial.reminders, dismissed: saved?.dismissed ?? initial.dismissed }
  } catch {
    return initial
  }
}

/** The reminders Aide starts with are sample data (stage 5 owns reminders). */
export const isSampleReminder = (r: Pick<Reminder, 'id'>): boolean => r.id.startsWith('r-seed-')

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
  addReminder: (r: ReminderInput, dueInDays: number) => void
  addReminderOn: (r: ReminderInput, due: string) => void
  toggleReminder: (id: string) => void
  removeReminder: (id: string) => void
  dismissAlert: (id: string) => void
  restoreAlert: (id: string) => void
}

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const v = useContext(StoreContext)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}
