import type { ReactNode } from 'react'
import { AlertTriangle, BellPlus, Check, CopyX, Info, ShieldAlert, TrendingUp, Wallet, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Alert } from '../lib/types'
import { useStore } from '../lib/store'
import { useFormat } from '../lib/format'
import { alertText } from '../i18n/alerts'

export function Card({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

const ICON = {
  'low-balance': Wallet,
  missed: AlertTriangle,
  suspicious: ShieldAlert,
  duplicate: CopyX,
  'price-change': TrendingUp,
}

export function AlertRow({ alert }: { alert: Alert }) {
  const { addReminder, dismissAlert, reminders } = useStore()
  const { t } = useTranslation()
  const { title, detail, suggestion } = alertText(alert, t, useFormat())
  const Icon = ICON[alert.kind] ?? Info
  const due = alert.suggestDueInDays
  const added = reminders.some((r) => r.alertId === alert.id)
  return (
    <div className={`alert ${alert.severity}`}>
      <span className="alert-icon"><Icon size={17} /></span>
      <div className="alert-main">
        <div className="alert-title">
          <span className={`pill ${alert.severity}`}>{t(`severity.${alert.severity}`)}</span>
          {title}
        </div>
        <p>{detail}</p>
        <div className="row-actions">
          {suggestion !== undefined &&
            due !== undefined &&
            (added ? (
              <span className="done-note"><Check size={14} /> {t('alert.reminderAdded')}</span>
            ) : (
              <button className="btn small" onClick={() => addReminder({ title: suggestion, alertId: alert.id }, due)}>
                <BellPlus size={14} /> {t('alert.remindMe')}
              </button>
            ))}
          <button className="btn small ghost" onClick={() => dismissAlert(alert.id)}>
            <X size={14} /> {t('alert.dismiss')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360
  return (
    <span className="avatar" style={{ background: `hsl(${h} 38% 32%)` }}>
      {initials}
    </span>
  )
}
