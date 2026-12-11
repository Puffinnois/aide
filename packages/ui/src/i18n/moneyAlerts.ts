// Words for the core's alerts (shared/finance.ts). Alerts carry data, not text: this turns each
// kind into a title, a detail line and, when the alert offers one, a reminder title, in the
// user's language. Amounts are in the alert's own currency.
import type { TFunction } from 'i18next'
import type { Alert } from '@aide/shared'

export interface MoneyAlertText {
  title: string
  detail: string
  /** Title of the reminder the alert offers, when it offers one. */
  suggestion?: string
}

export interface AlertFormat {
  minor: (amountMinor: number, currency: string, opts?: { round?: boolean; sign?: boolean }) => string
  date: (iso: string) => string
}

/** Short dates end with a full stop in some languages ("24 nov."): no double stop before the sentence's own. */
export const oneStop = (s: string) => s.replace(/\.\.(?=\s|$)/g, '.')

export function moneyAlertText(a: Alert, t: TFunction, f: AlertFormat, accountName: string): MoneyAlertText {
  const r = alertWords(a, t, f, accountName)
  return { title: oneStop(r.title), detail: oneStop(r.detail), ...(r.suggestion !== undefined && { suggestion: oneStop(r.suggestion) }) }
}

function alertWords(a: Alert, t: TFunction, f: AlertFormat, accountName: string): MoneyAlertText {
  const offer = a.suggestDueInDays !== undefined
  switch (a.kind) {
    case 'low-balance': {
      const amount = f.minor(a.balanceMinor, a.currency)
      const buffer = f.minor(a.bufferMinor, a.currency)
      const date = f.date(a.date)
      const below = a.bufferMinor > 0 ? t('moneyAlert.lowBalance.belowBuffer', { buffer }) : t('moneyAlert.lowBalance.belowZero')
      return {
        title:
          a.balanceMinor < 0
            ? t('moneyAlert.lowBalance.titleOverdrawn', { account: accountName, date })
            : t('moneyAlert.lowBalance.titleLow', { account: accountName, amount, date }),
        detail: a.cause
          ? `${t('moneyAlert.lowBalance.cause', { label: a.cause.label, amount: f.minor(Math.abs(a.cause.amountMinor), a.currency) })} ${below}`
          : below,
        ...(offer && { suggestion: t('moneyAlert.lowBalance.suggest', { account: accountName }) }),
      }
    }
    case 'missed':
      return {
        title: t('moneyAlert.missed.title', { merchant: a.merchant }),
        detail: `${t('moneyAlert.missed.detail', {
          amount: f.minor(Math.abs(a.amountMinor), a.currency),
          date: f.date(a.expectedDate),
          count: a.occurrences,
        })} ${accountName}.`,
        ...(offer && { suggestion: t('moneyAlert.missed.suggest', { merchant: a.merchant }) }),
      }
    case 'price-change': {
      const up = Math.abs(a.amountMinor) > Math.abs(a.previousMinor)
      return {
        title: t(up ? 'moneyAlert.priceChange.titleUp' : 'moneyAlert.priceChange.titleDown', {
          merchant: a.merchant,
          previous: f.minor(Math.abs(a.previousMinor), a.currency),
          amount: f.minor(Math.abs(a.amountMinor), a.currency),
        }),
        detail: `${t('moneyAlert.priceChange.detail', { date: f.date(a.date) })} ${accountName}.`,
      }
    }
    case 'unfamiliar':
      return {
        title: t('moneyAlert.unfamiliar.title', { merchant: a.merchant, amount: f.minor(Math.abs(a.amountMinor), a.currency) }),
        detail: `${
          a.usualMinor !== undefined
            ? t('moneyAlert.unfamiliar.detailUsual', { date: f.date(a.date), usual: f.minor(Math.abs(a.usualMinor), a.currency) })
            : t('moneyAlert.unfamiliar.detail', { date: f.date(a.date) })
        } ${accountName}.`,
        ...(offer && { suggestion: t('moneyAlert.unfamiliar.suggest', { merchant: a.merchant }) }),
      }
    case 'duplicate':
      return {
        title: t(a.count === 2 ? 'moneyAlert.duplicate.titleTwice' : 'moneyAlert.duplicate.title', { merchant: a.merchant, count: a.count }),
        detail: `${t('moneyAlert.duplicate.detail', {
          count: a.count,
          amount: f.minor(Math.abs(a.amountMinor), a.currency),
          date: f.date(a.date),
        })} ${accountName}.`,
        ...(offer && { suggestion: t('moneyAlert.duplicate.suggest', { merchant: a.merchant }) }),
      }
    case 'stale':
      return {
        title: t('moneyAlert.stale.title', { account: accountName, date: f.date(a.lastDate) }),
        detail: t('moneyAlert.stale.detail', { count: a.rhythmDays }),
      }
    case 'balance-gap':
      return {
        title:
          a.missingDays !== undefined
            ? t('moneyAlert.balanceGap.titleDays', { count: a.missingDays })
            : t('moneyAlert.balanceGap.title'),
        detail: t('moneyAlert.balanceGap.detail', {
          account: accountName,
          from: f.date(a.fromDate),
          to: f.date(a.toDate),
          amount: f.minor(Math.abs(a.differenceMinor), a.currency),
        }),
      }
  }
}
