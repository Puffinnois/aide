import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { Checkbox as AriaCheckbox, type CheckboxProps as AriaCheckboxProps } from 'react-aria-components'

export interface CheckboxProps extends Omit<AriaCheckboxProps, 'children' | 'className'> {
  children: ReactNode
}

/** A box the user ticks to say they understand (design: the account removal dialog). */
export function Checkbox({ children, ...props }: CheckboxProps) {
  return (
    <AriaCheckbox {...props} className="ui-checkbox">
      {({ isSelected }) => (
        <>
          <span className="ui-checkbox-box" aria-hidden>
            {isSelected && <Check size={13} strokeWidth={2.5} />}
          </span>
          <span>{children}</span>
        </>
      )}
    </AriaCheckbox>
  )
}
