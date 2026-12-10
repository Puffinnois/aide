import { useTranslation } from 'react-i18next'
import { useStore } from '../lib/store'
import { useFormat } from '../lib/format'
import { AlertRow, Card, Empty } from '../components/bits'
import { BalanceChart } from '../components/BalanceChart'

export function Money() {
  const s = useStore()
  const { t } = useTranslation()
  const f = useFormat()
  const low = s.forecast.filter((p) => p.projected).reduce((m, p) => (p.balance < m.balance ? p : m))
  const committed = s.recurring.filter((r) => r.amount < 0).reduce((sum, r) => sum - r.amount, 0)
  const total = s.budget.lines.reduce((sum, l) => sum + l.monthly, 0)
  const max = Math.max(...s.budget.lines.map((l) => l.monthly))
  const flagged = new Set(s.alerts.flatMap((a) => a.txnIds ?? []))
  const recent = [...s.txns].reverse().slice(0, 14)
  const left = s.budget.income - total
  const recurringOut = s.recurring.filter((r) => r.amount < 0).length

  return (
    <div className="view">
      <header className="page-head">
        <div>
          <h1>{t('money.title')}</h1>
          <p className="lede">{t('money.lede')}</p>
        </div>
      </header>

      <div className="tiles">
        <div className="tile">
          <div className="stat-label">{t('money.balance')}</div>
          <div className="tile-value">{f.money(s.balance)}</div>
        </div>
        <div className={`tile ${low.balance < s.buffer ? 'warn' : ''}`}>
          <div className="stat-label">{t('money.lowest')}</div>
          <div className="tile-value">{f.money(low.balance)}</div>
          <div className="stat-sub">{f.relative(low.date)}</div>
        </div>
        <div className="tile">
          <div className="stat-label">{t('money.committed')}</div>
          <div className="tile-value">{f.money(committed)}</div>
          <div className="stat-sub">{t('money.recurringCount', { count: recurringOut })}</div>
        </div>
        <div className="tile">
          <div className="stat-label">{t('money.spend')}</div>
          <div className="tile-value">{f.money(total, { round: true })}</div>
          <div className="stat-sub">
            {left >= 0
              ? t('money.leftFromIncome', { amount: f.money(left, { round: true }) })
              : t('money.overIncome', { amount: f.money(-left, { round: true }) })}
          </div>
        </div>
      </div>

      <Card title={t('money.chartTitle')}>
        <BalanceChart points={s.forecast} buffer={s.buffer} />
        <p className="footnote">{t('money.chartNote')}</p>
      </Card>

      <div className="grid two even">
        <Card title={t('money.alerts')}>
          {s.alerts.length === 0 ? <Empty>{t('money.noAlerts')}</Empty> : s.alerts.map((a) => <AlertRow key={a.id} alert={a} />)}
        </Card>

        <Card title={t('money.whereItGoes')}>
          <div className="legend">
            <span><i className="sw fixed" /> {t('money.committedPayments')}</span>
            <span><i className="sw variable" /> {t('money.dayToDay')}</span>
          </div>
          <div className="bars">
            {s.budget.lines.map((l) => (
              <div
                className="bar-row"
                key={l.category}
                title={t('money.barHint', {
                  category: t(`category.${l.category}`),
                  fixed: f.money(l.fixed),
                  variable: f.money(l.monthly - l.fixed),
                })}
              >
                <span className="bar-label">{t(`category.${l.category}`)}</span>
                <span className="bar-track">
                  {l.fixed > 0 && <i className="seg fixed" style={{ width: `${(l.fixed / max) * 100}%` }} />}
                  {l.monthly - l.fixed > 0.5 && <i className="seg variable" style={{ width: `${((l.monthly - l.fixed) / max) * 100}%` }} />}
                </span>
                <span className="num">{f.money(l.monthly, { round: true })}</span>
              </div>
            ))}
          </div>
          <p className="footnote">{t('money.incomeNote', { amount: f.money(s.budget.income, { round: true }) })}</p>
        </Card>
      </div>

      <div className="grid two even">
        <Card title={t('money.recurring')}>
          <table className="table">
            <thead>
              <tr><th>{t('money.payee')}</th><th>{t('money.category')}</th><th className="r">{t('money.amount')}</th><th className="r">{t('money.next')}</th></tr>
            </thead>
            <tbody>
              {s.recurring.map((r) => (
                <tr key={r.merchant}>
                  <td>{r.merchant}</td>
                  <td className="muted">{t(`category.${r.category}`)}</td>
                  <td className="r num">{f.money(r.amount, { sign: true })}</td>
                  <td className="r">
                    {r.overdueDays > 2 ? <span className="pill warning">{t('money.missing')}</span> : <span className="muted">{f.date(r.nextDate)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title={t('money.recent')}>
          <table className="table">
            <tbody>
              {recent.map((tx) => (
                <tr key={tx.id} className={flagged.has(tx.id) ? 'flagged' : ''}>
                  <td className="muted nowrap">{f.date(tx.date)}</td>
                  <td>
                    {tx.merchant} {flagged.has(tx.id) && <span className="pill critical">{t('money.flagged')}</span>}
                  </td>
                  <td className={`r num ${tx.amount > 0 ? 'pos' : ''}`}>{f.money(tx.amount, { sign: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  )
}
