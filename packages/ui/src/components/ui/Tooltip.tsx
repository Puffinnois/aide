import type { ReactElement, ReactNode } from 'react'
import { OverlayArrow, Tooltip as AriaTooltip, TooltipTrigger } from 'react-aria-components'

export interface TooltipProps {
  /** A react-aria Button (or Focusable) so the tooltip also opens on keyboard focus. */
  children: ReactElement
  content: ReactNode
  placement?: 'top' | 'bottom' | 'start' | 'end'
}

/** A short hint on hover and focus. Never the only place a piece of information lives. */
export function Tooltip({ children, content, placement = 'top' }: TooltipProps) {
  return (
    <TooltipTrigger delay={500} closeDelay={100}>
      {children}
      <AriaTooltip placement={placement} offset={8} className="ui-tooltip">
        <OverlayArrow className="ui-tooltip-arrow">
          <svg width={10} height={6} viewBox="0 0 10 6" aria-hidden>
            <path d="M0 0 L5 6 L10 0" />
          </svg>
        </OverlayArrow>
        {content}
      </AriaTooltip>
    </TooltipTrigger>
  )
}
