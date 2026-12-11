import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CombinedEstimateResponse } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { estimateBars } from '../../lib/moneyModel'
import type { Loadable } from '../../lib/moneyData'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'

/**
 * The monthly estimate by category, every account together in the display currency
 * (GET /v1/estimate). Each bar shows its committed part and its day-to-day part; hovering or
 * focusing a bar reads out the split (spec §14.2: hover details on every chart).
 */
export function EstimateCard({ estimate }: { estimate: Loadable<CombinedEstimateResponse> }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [active, setActive] = useState<string | null>(null)
  const data = estimate.data
  const bars = data ? estimateBars(data.lines) : []
  const current = bars.find((b) => b.category === active)

  return (
    <section className="card" aria-labelledby="money-estimate">
      <div className="card-head">
        <h2 id="money-estimate">{t('money.estimate.title')}</h2>
      </div>
      {estimate.loading ? (
        <SkeletonGroup label={t('ui.loading')}>
          {[70, 45, 30, 22, 15].map((w) => (
            <Skeleton key={w} width={`${w}%`} />
          ))}
        </SkeletonGroup>
      ) : !data ? (
        <p className="muted-line">{t('money.unavailable')}</p>
      ) : bars.length === 0 ? (
        <p className="muted-line">{t('money.estimate.none')}</p>
      ) : (
        <>
          <ul className="bars" aria-describedby="money-estimate-readout">
            {bars.map((b) => {
              const detail = t('money.estimate.detail', {
                category: t(`category.${b.category}`),
                fixed: f.minor(b.fixedMinor, data.currency, { round: true }),
                variable: f.minor(b.dayToDayMinor, data.currency, { round: true }),
              })
              return (
                <li
                  key={b.category}
                  className={`bar-row ${active === b.category ? 'on' : ''}`}
                  tabIndex={0}
                  aria-label={`${detail} ${f.minor(b.monthlyMinor, data.currency, { round: true })}`}
                  onPointerEnter={() => setActive(b.category)}
                  onPointerLeave={() => setActive(null)}
                  onFocus={() => setActive(b.category)}
                  onBlur={() => setActive(null)}
                >
                  <span className="bar-label">{t(`category.${b.category}`)}</span>
                  <span className="bar-track" aria-hidden>
                    {b.fixedMinor > 0 && <i className="seg fixed" style={{ width: `${b.fixedPercent}%` }} />}
                    {b.dayToDayMinor > 0 && <i className="seg variable" style={{ width: `${b.dayToDayPercent}%` }} />}
                  </span>
                  <span className="num">{f.minor(b.monthlyMinor, data.currency, { round: true })}</span>
                </li>
              )
            })}
          </ul>
          <div className="legend estimate-legend">
            <span>
              <i className="sw fixed" aria-hidden /> {t('money.estimate.committed')}
            </span>
            <span>
              <i className="sw variable" aria-hidden /> {t('money.estimate.dayToDay')}
            </span>
            <span>{t('money.estimate.transfers')}</span>
          </div>
          <p id="money-estimate-readout" className="footnote" aria-live="polite">
            {current
              ? t('money.estimate.detail', {
                  category: t(`category.${current.category}`),
                  fixed: f.minor(current.fixedMinor, data.currency, { round: true }),
                  variable: f.minor(current.dayToDayMinor, data.currency, { round: true }),
                })
              : t('money.estimate.hint')}
          </p>
        </>
      )}
    </section>
  )
}
