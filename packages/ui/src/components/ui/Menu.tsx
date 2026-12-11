import type { ReactNode } from 'react'
import {
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuTrigger,
  Separator,
  type MenuItemProps as AriaMenuItemProps,
  type MenuProps as AriaMenuProps,
} from 'react-aria-components'
import { Popover } from './Popover'

export interface MenuProps<T> extends AriaMenuProps<T> {
  /** The button that opens the menu, usually a <Button>. */
  trigger: ReactNode
  /** Accessible name of the menu. */
  label: string
}

/** A list of actions behind a button (design: the account's ••• menu). */
export function Menu<T extends object>({ trigger, label, ...props }: MenuProps<T>) {
  return (
    <MenuTrigger>
      {trigger}
      <Popover placement="bottom end">
        <AriaMenu {...props} aria-label={label} className="ui-menu" />
      </Popover>
    </MenuTrigger>
  )
}

export interface MenuItemProps extends AriaMenuItemProps {
  /** Removes something: shown in the critical colour, with a word that says so. */
  danger?: boolean
}

export function MenuItem({ danger = false, ...props }: MenuItemProps) {
  const textValue = props.textValue ?? (typeof props.children === 'string' ? props.children : undefined)
  return <AriaMenuItem {...props} textValue={textValue} className={danger ? 'ui-menu-item danger' : 'ui-menu-item'} />
}

export function MenuSeparator() {
  return <Separator className="ui-menu-separator" />
}
