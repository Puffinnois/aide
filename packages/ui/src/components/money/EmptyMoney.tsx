import { Trans, useTranslation } from 'react-i18next'
import { useImporter } from '../../lib/importer'
import { useMoneyMode } from '../../lib/moneyMode'
import { Button } from '../ui/Button'
import { Skeleton } from '../ui/Skeleton'

/** Where the first statement goes when the user has not chosen one: the core's default. */
const DEFAULT_FOLDER = '~/Aide/Import'

/**
 * Money before the first import (design: stage-2/Empty.dc.html): how to get a statement in, the
 * sample data as a choice, and the shapes of what will appear. Dropping a file anywhere on the
 * window works here too (ImportProvider).
 */
export function EmptyMoney() {
  const { t } = useTranslation()
  const importer = useImporter()
  const { exploreSample } = useMoneyMode()
  const strong = { b: <strong className="strong" /> }

  return (
    <div className="view money empty-money">
      <header className="page-head money-head">
        <div>
          <h1>{t('money.title')}</h1>
          <p className="lede">{t('empty.lede')}</p>
        </div>
      </header>

      <div className="empty-row">
        <section className="card empty-start" aria-labelledby="empty-start">
          <h2 id="empty-start" className="title-heading">{t('empty.start.title')}</h2>
          <div className="empty-drop">
            <div className="strong">{t('empty.start.drop')}</div>
            <p>{t('empty.start.formats')}</p>
            <Button variant="primary" onPress={importer.start}>
              {t('empty.start.choose')}
            </Button>
          </div>
          <ol className="empty-steps">
            <li>
              <Trans i18nKey="empty.steps.export" components={strong} />
            </li>
            <li>{t('empty.steps.months')}</li>
            <li>
              <Trans i18nKey="empty.steps.folder" values={{ folder: importer.folder ?? DEFAULT_FOLDER }} components={strong} />
            </li>
          </ol>
        </section>
        <aside className="card empty-sample" aria-labelledby="empty-sample">
          <h2 id="empty-sample" className="title-heading">{t('empty.sample.title')}</h2>
          <p>{t('empty.sample.body')}</p>
          <div>
            <Button onPress={exploreSample}>{t('empty.sample.explore')}</Button>
          </div>
        </aside>
      </div>

      <MoneyShapes />
    </div>
  )
}

/** The parts an import fills, as grey shapes in their final place. */
export function MoneyShapes() {
  const { t } = useTranslation()
  const parts = [
    { label: t('empty.shapes.balances'), width: '80%' },
    { label: t('empty.shapes.committed'), width: '70%' },
    { label: t('empty.shapes.dayToDay'), width: '75%' },
    { label: t('empty.shapes.alerts'), width: '65%' },
  ]
  return (
    <section className="card empty-shapes" aria-labelledby="empty-shapes">
      <h2 id="empty-shapes">{t('empty.shapes.title')}</h2>
      <div className="empty-shape-tiles">
        {parts.map((p) => (
          <div key={p.label}>
            <Skeleton width="60%" />
            <Skeleton shape="figure" width={p.width} />
            <div className="caption">{p.label}</div>
          </div>
        ))}
      </div>
      <Skeleton shape="block" />
      <div className="caption">{t('empty.shapes.forecast')}</div>
    </section>
  )
}
