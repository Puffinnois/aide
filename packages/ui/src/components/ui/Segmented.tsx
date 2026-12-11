import { ToggleButton, ToggleButtonGroup, type Key } from 'react-aria-components'

export interface SegmentedOption {
  id: string
  label: string
}

export interface SegmentedProps {
  /** Accessible name of the group: "Chart or table". */
  label: string
  options: SegmentedOption[]
  value: string
  onChange: (id: string) => void
  className?: string
}

/** Two or three exclusive views of the same thing (design: the forecast's Chart / Table switch). */
export function Segmented({ label, options, value, onChange, className }: SegmentedProps) {
  return (
    <ToggleButtonGroup
      aria-label={label}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys: Set<Key>) => {
        const [first] = keys
        if (first !== undefined) onChange(String(first))
      }}
      className={['ui-segmented', className].filter(Boolean).join(' ')}
    >
      {options.map((o) => (
        <ToggleButton key={o.id} id={o.id} className="ui-segment">
          {o.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}
