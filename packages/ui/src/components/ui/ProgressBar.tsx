import { ProgressBar as AriaProgressBar } from 'react-aria-components'

/** How far something long has come, in percent (design: stage-3/Mailboxes.dc.html). Words beside it say what. */
export function ProgressBar({ label, percent, className }: { label: string; percent: number; className?: string }) {
  return (
    <AriaProgressBar aria-label={label} value={percent} className={['ui-progress', className].filter(Boolean).join(' ')}>
      <div className="ui-progress-fill" style={{ width: `${percent}%` }} />
    </AriaProgressBar>
  )
}
