import { Button as AriaButton, composeRenderProps, type ButtonProps as AriaButtonProps } from 'react-aria-components'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

export interface ButtonProps extends AriaButtonProps {
  /** primary: the one action a card recommends. danger: removes something the core cannot undo. */
  variant?: ButtonVariant
  size?: 'medium' | 'small'
  /** Square, icon only: give it an aria-label. */
  icon?: boolean
}

/** A labelled action (design system: Button). The label says what happens. */
export function Button({ variant = 'secondary', size = 'medium', icon = false, className, ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      className={composeRenderProps(className, (extra) =>
        ['ui-button', variant, size === 'small' && 'small', icon && 'icon', extra].filter(Boolean).join(' '),
      )}
    />
  )
}
