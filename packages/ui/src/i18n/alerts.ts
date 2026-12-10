import type { TFunction } from 'i18next'
import type { Alert } from '../lib/types'
import type { Format } from '../lib/format'

export interface AlertText {
  title: string
  detail: string
  /** Title of the reminder the alert offers, if any. */
  suggestion?: string
}

export function alertText(a: Alert, t: TFunction, { money }: Format): AlertText {
  switch (a.kind) {
    case 'low-balance': {
      const buffer = money(a.buffer)
      return {
        title:
          a.balance < 0
            ? t('alert.lowBalance.titleOverdrawn', { count: a.days })
            : t('alert.lowBalance.titleLow', { count: a.days, amount: money(a.balance) }),
        detail: a.cause
          ? t('alert.lowBalance.detailWithCause', { label: a.cause.label, amount: money(a.cause.amount), buffer })
          : t('alert.lowBalance.detail', { buffer }),
        suggestion: t('alert.lowBalance.suggest'),
      }
    }
    case 'missed':
      return {
        title: t('alert.missed.title', { merchant: a.merchant }),
        detail: `${t('alert.missed.usual', { count: a.months, amount: money(a.amount) })} ${t('alert.missed.late', { count: a.overdueDays })}`,
        suggestion: t('alert.missed.suggest', { merchant: a.merchant }),
      }
    case 'price-change': {
      const diff = Math.abs(a.amount - a.previous)
      return {
        title: t(a.amount > a.previous ? 'alert.priceChange.titleUp' : 'alert.priceChange.titleDown', {
          merchant: a.merchant,
          amount: money(diff),
        }),
        detail: t('alert.priceChange.detail', {
          amount: money(a.amount),
          previous: money(a.previous),
          yearly: money(diff * 12),
        }),
      }
    }
    case 'suspicious':
      return {
        title: t('alert.suspicious.title', { amount: money(a.amount) }),
        detail: t('alert.suspicious.detail', { merchant: a.merchant }),
        suggestion: t('alert.suspicious.suggest', { merchant: a.merchant }),
      }
    case 'duplicate':
      return {
        title: t('alert.duplicate.title', { merchant: a.merchant }),
        detail: t('alert.duplicate.detail', { count: a.count, amount: money(a.amount) }),
        suggestion: t('alert.duplicate.suggest', { merchant: a.merchant }),
      }
  }
}
