// The import history as Money lists it, without React: what a run did, and whether it can be undone.
import type { TFunction } from 'i18next'
import type { ImportHistoryItem } from '@aide/shared'

/** "38 added, 2 skipped", or what became of a run that added nothing. `date`: a day in words. */
export function runOutcome(t: TFunction, run: Pick<ImportHistoryItem, 'status' | 'newCount' | 'knownCount' | 'conflictCount' | 'undoneAt'>, date: (timestamp: string) => string): string {
  if (run.undoneAt) return t('money.imports.undone', { date: date(run.undoneAt) })
  switch (run.status) {
    case 'running':
      return t('money.imports.running')
    case 'failed':
      return t('money.imports.failed')
    case 'needs-profile':
      return t('money.imports.needsProfile')
    case 'succeeded': {
      const added = run.newCount > 0 ? t('money.imports.added', { count: run.newCount }) : t('money.imports.nothingNew')
      const left = run.knownCount + run.conflictCount
      return left > 0 ? t('money.imports.counts', { added, skipped: t('money.imports.skipped', { count: left }) }) : added
    }
  }
}

export const canUndo = (run: Pick<ImportHistoryItem, 'status' | 'undoneAt'>): boolean => run.status === 'succeeded' && !run.undoneAt
