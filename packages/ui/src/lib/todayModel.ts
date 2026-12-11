// What Today and the navigation show from the money data, worked out without React so the tests
// run without a browser. Same response shapes for live and sample data, as in ./moneyModel.
import { addDays, type Alert, type Recurring } from '@aide/shared'
import type { Reminder } from './types'

/** The Money badge: alerts still open, the same count as Money's "Needs a look · N". */
export function openAlertCount(items: readonly Pick<Alert, 'status'>[]): number {
  return items.filter((a) => a.status === 'open').length
}

/** One entry of "Coming up": a payment a recurring series expects, or a reminder falling due. */
export type ComingUpItem =
  | { kind: 'payment'; id: string; date: string; name: string; amountMinor: number; currency: string }
  | { kind: 'reminder'; id: string; date: string; name: string }

export interface ComingUpOptions {
  /** Days ahead a payment is listed: today and the `horizon` days after it. */
  horizon?: number
  /** Days ahead a reminder counts as coming up; late ones always do. */
  reminderHorizon?: number
  limit?: number
}

/**
 * The next few things on the calendar, soonest first: payments of live series (not overdue ones,
 * which are alerts; not ignored or ended ones) expected from today on, and open reminders due soon.
 */
export function comingUp(
  recurring: readonly Recurring[],
  reminders: readonly Reminder[],
  currencies: ReadonlyMap<string, string>,
  today: string,
  { horizon = 14, reminderHorizon = 2, limit = 4 }: ComingUpOptions = {},
): ComingUpItem[] {
  const last = addDays(today, horizon)
  const payments: ComingUpItem[] = recurring
    .filter((r) => r.state === 'active' && r.nextExpectedDate >= today && r.nextExpectedDate <= last)
    .map((r) => ({
      kind: 'payment',
      id: r.id,
      date: r.nextExpectedDate,
      name: r.merchantName,
      amountMinor: r.usualAmountMinor,
      currency: currencies.get(r.accountId) ?? '',
    }))
  const dueBy = addDays(today, reminderHorizon)
  const due: ComingUpItem[] = reminders
    .filter((r) => !r.done && r.due <= dueBy)
    .map((r) => ({ kind: 'reminder', id: r.id, date: r.due, name: r.title }))
  return [...due, ...payments]
    .filter((i) => i.kind === 'reminder' || i.currency !== '')
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
    .slice(0, limit)
}

const SEVERITY = { critical: 0, warning: 1, info: 2 }

/** The money alerts Today lists under "Needs your attention": open ones, most severe first. */
export function attentionAlerts(items: readonly Alert[], limit = 4): Alert[] {
  return items
    .filter((a) => a.status === 'open')
    .sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
}
