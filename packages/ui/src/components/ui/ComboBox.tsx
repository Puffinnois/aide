import { ChevronDown } from 'lucide-react'
import {
  Button as AriaButton,
  ComboBox as AriaComboBox,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  type Key,
} from 'react-aria-components'
import { Popover } from './Popover'

export interface ComboBoxOption {
  id: string
  label: string
  hint?: string
}

export interface ComboBoxProps {
  label: string
  placeholder?: string
  options: ComboBoxOption[]
  /** What is typed: the caller filters the options with it (they may come from the core). */
  inputValue: string
  onInputChange: (value: string) => void
  selected: string | null
  onSelect: (id: string | null) => void
  /** Shown in the list when no option matches. */
  empty: string
  autoFocus?: boolean
}

/** Pick one item from a list long enough to search (design: merging a merchant into another). */
export function ComboBox({ label, placeholder, options, inputValue, onInputChange, selected, onSelect, empty, autoFocus }: ComboBoxProps) {
  return (
    <AriaComboBox
      className="ui-combobox"
      items={options}
      inputValue={inputValue}
      onInputChange={onInputChange}
      selectedKey={selected}
      onSelectionChange={(key: Key | null) => onSelect(key === null ? null : String(key))}
      menuTrigger="focus"
      allowsEmptyCollection
    >
      <Label className="ui-field-label">{label}</Label>
      <div className="ui-combobox-field">
        <Input className="ui-input" placeholder={placeholder} autoFocus={autoFocus} />
        <AriaButton className="ui-button ghost small icon">
          <ChevronDown size={14} aria-hidden />
        </AriaButton>
      </div>
      <Popover placement="bottom start">
        <ListBox className="ui-listbox" renderEmptyState={() => <div className="ui-listbox-empty">{empty}</div>}>
          {(o: ComboBoxOption) => (
            <ListBoxItem id={o.id} textValue={o.label} className="ui-option">
              <span className="grow">{o.label}</span>
              {o.hint && <span className="ui-option-hint">{o.hint}</span>}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaComboBox>
  )
}
