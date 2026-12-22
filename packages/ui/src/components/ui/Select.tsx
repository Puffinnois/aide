import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  Button as AriaButton,
  Label,
  ListBox,
  ListBoxItem,
  Select as AriaSelect,
  SelectValue,
  type Key,
} from 'react-aria-components'
import { Popover } from './Popover'

export interface SelectOption {
  id: string
  label: string
  /** Shown in the list only, after the label. */
  hint?: string
  lang?: string
}

export interface SelectProps {
  /** Visible label, or `aria-label` when the context already says what it is. */
  label?: string
  'aria-label'?: string
  options: SelectOption[]
  value: string
  onChange: (id: string) => void
  className?: string
  isDisabled?: boolean
  /** Rendered before the value in the button. */
  icon?: ReactNode
}

/** One choice from a short list (display currency, language, a transaction's category). */
export function Select({ label, options, value, onChange, className, isDisabled = false, icon, ...aria }: SelectProps) {
  return (
    <AriaSelect
      aria-label={aria['aria-label']}
      value={value}
      isDisabled={isDisabled}
      onChange={(key: Key | null) => {
        if (key !== null) onChange(String(key))
      }}
      className={['select', className].filter(Boolean).join(' ')}
    >
      {label && <Label className="ui-label">{label}</Label>}
      <AriaButton className="ui-button secondary small ui-select-button">
        {icon}
        <SelectValue className="ui-select-value" />
        <ChevronDown size={14} aria-hidden />
      </AriaButton>
      <Popover placement="bottom start">
        <ListBox className="ui-listbox" items={options}>
          {(o) => (
            <ListBoxItem id={o.id} textValue={o.label} className="ui-option" lang={o.lang}>
              <span className="grow">{o.label}</span>
              {o.hint && <span className="ui-option-hint">{o.hint}</span>}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaSelect>
  )
}
