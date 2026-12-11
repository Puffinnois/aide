// The alert lifecycle (spec §7.7): what one analysis run's findings do to the alerts already
// stored for the account. Pure: the runner (analysis/run.ts) loads the live alerts, asks for the
// plan and applies it.
//
// An alert's identity is its key (analysis/alerts.ts says what each kind's key names and why it
// does not move while the same problem goes on). Per key:
//
//   stored alert   found this run         action
//   none           yes                    open a new alert
//   open           yes, same figures      nothing (no write, no updated_at churn)
//   open           yes, new figures       refresh the figures
//   dismissed      yes, not worse         nothing: it stays as the user dismissed it
//   dismissed      yes, more severe       reopen, with the new figures
//   open           no                     resolve
//   dismissed      no                     resolve
//   resolved       yes                    (not live) a new alert, as for "none"
//
// Decisions:
// - A dismissed alert is left exactly as the user saw it: its figures are not refreshed while it
//   stays dismissed. The dismissal was about what they saw, and the stored severity is then the
//   one they dismissed, which is what "materially worse" is measured against.
// - Materially worse means a higher severity: a low balance that was a warning (under the buffer)
//   and is now critical (below zero). The other kinds never change severity. Figures that move
//   within one severity (the low point a little lower) do not reopen anything.
// - `suggestDueInDays` is set when an alert is raised and kept on refresh: the schema reads it
//   from the day the alert was raised, and recomputing it from each run's `today` would change a
//   figure every day for nothing.
import type { Alert, Severity } from '@aide/shared'
import type { NewAlert } from '../stores/alerts.js'

export type AlertAction =
  | { type: 'open'; alert: NewAlert }
  | { type: 'refresh'; id: string; alert: NewAlert }
  /** A dismissed alert whose condition got more severe: new figures, and open again. */
  | { type: 'reopen'; id: string; alert: NewAlert }
  | { type: 'resolve'; id: string }

const RANK: Readonly<Record<Severity, number>> = { critical: 0, warning: 1, info: 2 }

/** Whether `next` is a higher severity than `current`. */
export const moreSevere = (next: Severity, current: Severity): boolean => RANK[next] < RANK[current]

/** What the analysis would write for a stored alert: everything but identity and lifecycle. */
export function findingOf(alert: Alert): NewAlert {
  const { id: _id, status: _status, createdAt: _c, updatedAt: _u, dismissedAt: _d, resolvedAt: _r, ...rest } = alert
  return rest
}

/** JSON with object keys sorted and undefined left out, so two equal findings compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const sameFinding = (a: NewAlert, b: NewAlert): boolean => canonical(a) === canonical(b)

/** The new figures, with the stored alert's `suggestDueInDays` kept (see above). */
function carried(found: NewAlert, stored: Alert): NewAlert {
  const { suggestDueInDays: _drop, ...rest } = found
  return (stored.suggestDueInDays === undefined ? rest : { ...rest, suggestDueInDays: stored.suggestDueInDays }) as NewAlert
}

/**
 * The actions that bring the stored alerts of one account in line with what a run found.
 * `found`: this run's alerts, bound to stored series. `live`: the account's open and dismissed
 * alerts. Two findings with one key would be an analysis bug; the first (the most severe, as the
 * analysis sorts them) is kept.
 */
export function planAlerts(found: readonly NewAlert[], live: readonly Alert[]): AlertAction[] {
  const byKey = new Map(live.map((a) => [a.key, a]))
  const seen = new Set<string>()
  const actions: AlertAction[] = []
  for (const f of found) {
    if (seen.has(f.key)) continue
    seen.add(f.key)
    const stored = byKey.get(f.key)
    if (stored === undefined) {
      actions.push({ type: 'open', alert: f })
      continue
    }
    const next = carried(f, stored)
    if (stored.status === 'dismissed') {
      if (moreSevere(next.severity, stored.severity)) actions.push({ type: 'reopen', id: stored.id, alert: next })
      continue
    }
    if (!sameFinding(next, findingOf(stored))) actions.push({ type: 'refresh', id: stored.id, alert: next })
  }
  for (const a of live) if (!seen.has(a.key)) actions.push({ type: 'resolve', id: a.id })
  return actions
}
