import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useCoreProblem } from '../lib/coreContext'

/** The one place a problem with the core is shown: above the current view, until it is solved. */
export function CoreProblem() {
  const problem = useCoreProblem()
  const { t } = useTranslation()
  if (!problem) return null
  return (
    <div className="core-problem" role="alert">
      <AlertTriangle size={16} aria-hidden />
      <div>
        <strong>{t(`problem.${problem.kind}.title`)}</strong>
        <p>{t(`problem.${problem.kind}.detail`, { code: problem.code })}</p>
      </div>
    </div>
  )
}
