import type { ReactNode } from 'react'
import { Switch as AriaSwitch, type SwitchProps as AriaSwitchProps } from 'react-aria-components'

export interface SwitchProps extends Omit<AriaSwitchProps, 'children' | 'className'> {
  /** The visible word beside the track: the state, "On" or "Off", so it is never colour alone. */
  children: ReactNode
}

/** A setting that is on or off and applies at once (design: Settings, "Also watch Downloads"). */
export function Switch({ children, ...props }: SwitchProps) {
  return (
    <AriaSwitch {...props} className="ui-switch">
      <span className="ui-switch-track" aria-hidden>
        <span className="ui-switch-thumb" />
      </span>
      <span>{children}</span>
    </AriaSwitch>
  )
}
