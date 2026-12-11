// The alert lifecycle and the user's actions on alerts and recurring series (spec §7.7). The
// runner that applies the lifecycle after each analysis is analysis/run.ts.
export { findingOf, moreSevere, planAlerts, sameFinding, type AlertAction } from './lifecycle.js'
export { AlertService, type ActionResult, type AlertFilter, type SeriesFilter } from './service.js'
