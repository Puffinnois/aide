import { Popover as AriaPopover, composeRenderProps, type PopoverProps } from 'react-aria-components'

/** A floating panel anchored to its trigger: menus, select lists and small forms use it. */
export function Popover({ className, offset = 6, ...props }: PopoverProps) {
  return (
    <AriaPopover
      {...props}
      offset={offset}
      className={composeRenderProps(className, (extra) => ['ui-popover', extra].filter(Boolean).join(' '))}
    />
  )
}
