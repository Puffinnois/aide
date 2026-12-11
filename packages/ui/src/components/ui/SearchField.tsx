import { Search, X } from 'lucide-react'
import { Button as AriaButton, Input, SearchField as AriaSearchField } from 'react-aria-components'

export interface SearchFieldProps {
  /** Accessible name. */
  label: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  /** Accessible name of the clear button. */
  clearLabel: string
  className?: string
}

/** A text filter with a clear button; Escape clears it too. */
export function SearchField({ label, placeholder, value, onChange, clearLabel, className }: SearchFieldProps) {
  return (
    <AriaSearchField aria-label={label} value={value} onChange={onChange} className={['ui-search', className].filter(Boolean).join(' ')}>
      <Search size={15} aria-hidden />
      <Input placeholder={placeholder} className="ui-search-input" />
      {value !== '' && (
        <AriaButton className="ui-button ghost small icon" aria-label={clearLabel}>
          <X size={14} aria-hidden />
        </AriaButton>
      )}
    </AriaSearchField>
  )
}
