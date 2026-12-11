import { useState } from 'react'
import { BellPlus, Check, RotateCcw, Upload, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Alert, AlertList } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useStore } from '../../lib/store'
import { useMoneyActions, type Loadable } from '../../lib/moneyData'
import { splitAlerts } from '../../lib/moneyModel'
import { moneyAlertText } from '../../i18n/moneyAlerts'
import { useImporter } from '../../lib/importer'
import { Button } from '../ui/Button'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'

interface Props {
  alerts: Loadable<AlertList>
  accountNames: ReadonlyMap<string, string>
}

/** "Needs a look": open alerts first, dismissed ones on request so they can be reopened. */
export function AlertsCard({ alerts, accountNames }: Props) {
  const { t } = useTranslation()
  const [showDismissed, setShowDismissed] = useState(false)
  const { open, dismissed } = splitAlerts(alerts.data?.items ?? [])

  return (
    <section className="card" aria-labelledby="money-alerts">
      <div className="card-head">
        <h2 id="money-alerts">{t('money.alerts.title', { count: open.length })}</h2>
        {dismissed.length > 0 && (
          <Button variant="ghost" size="small" onPress={() => setShowDismissed((v) => !v)} aria-expanded={showDismissed}>
            {showDismissed ? t('money.alerts.hideDismissed') : t('money.alerts.showDismissed', { count: dismissed.length })}
          </Button>
        )}
      </div>
      {alerts.loading ? (
        <SkeletonGroup label={t('ui.loading')}>
          <Skeleton width="55%" />
          <Skeleton width="80%" />
          <Skeleton width="45%" />
        </SkeletonGroup>
      ) : !alerts.data ? (
        <p className="muted-line">{t('money.unavailable')}</p>
      ) : (
        <>
          {open.length === 0 && <p className="muted-line">{t('money.alerts.none')}</p>}
          <ul className="money-alerts">
            {open.map((a) => (
              <MoneyAlertRow key={a.id} alert={a} accountName={accountNames.get(a.accountId) ?? ''} />
            ))}
            {showDismissed &&
              dismissed.map((a) => <MoneyAlertRow key={a.id} alert={a} accountName={accountNames.get(a.accountId) ?? ''} />)}
          </ul>
        </>
      )}
    </section>
  )
}

function MoneyAlertRow({ alert, accountName }: { alert: Alert; accountName: string }) {
  const { t } = useTranslation()
  const f = useFormat()
  const actions = useMoneyActions()
  const { addReminder, reminders } = useStore()
  const importer = useImporter()
  const { title, detail, suggestion } = moneyAlertText(alert, t, f, accountName)
  const dismissed = alert.status === 'dismissed'
  const due = alert.suggestDueInDays
  const added = reminders.some((r) => r.alertId === alert.id)
  return (
    <li className={`money-alert ${dismissed ? 'is-dismissed' : ''}`}>
      <span className={`pill ${alert.severity}`}>{t(`severity.${alert.severity}`)}</span>
      <div className="money-alert-text">
        <div className="strong">{title}</div>
        <div className="money-alert-detail">{detail}</div>
      </div>
      <div className="money-alert-actions">
        {dismissed ? (
          <>
            <span className="caption">{t('money.alerts.dismissedTag')}</span>
            <Button variant="ghost" onPress={() => actions.reopenAlert(alert)}>
              <RotateCcw size={14} aria-hidden /> {t('money.alerts.reopen')}
            </Button>
          </>
        ) : (
          <>
            {alert.kind === 'balance-gap' && (
              <Button onPress={importer.start}>
                <Upload size={14} aria-hidden /> {t('import.missingPeriod')}
              </Button>
            )}
            {suggestion !== undefined &&
              due !== undefined &&
              (added ? (
                <span className="done-note">
                  <Check size={14} aria-hidden /> {t('alert.reminderAdded')}
                </span>
              ) : (
                <Button onPress={() => addReminder({ title: suggestion, alertId: alert.id }, due)}>
                  <BellPlus size={14} aria-hidden /> {t('alert.remindMe')}
                </Button>
              ))}
            <Button variant="ghost" onPress={() => actions.dismissAlert(alert, title)}>
              <X size={14} aria-hidden /> {t('alert.dismiss')}
            </Button>
          </>
        )}
      </div>
    </li>
  )
}
