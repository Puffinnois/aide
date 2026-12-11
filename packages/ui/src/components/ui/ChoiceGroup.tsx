import type { ReactNode } from 'react'
import { Label, Radio, RadioGroup } from 'react-aria-components'

export interface Choice {
  id: string
  /** The choice itself, in the body text. */
  label: ReactNode
  /** A second line in smaller text: what the choice covers. */
  detail?: ReactNode
  /** On the right, in small text: a fact that helps choose ("Dates follow on"). */
  aside?: ReactNode
  /** After the card, inside its frame, shown while the choice is selected (a name to type). */
  extra?: ReactNode
}

export interface ChoiceGroupProps {
  /** A visible legend, or `aria-label` when the dialog's title already asks the question. */
  label?: string
  'aria-label'?: string
  choices: Choice[]
  value: string
  onChange: (id: string) => void
  /** Cards in a row that wraps (two short answers), or a column (a list of accounts). */
  layout?: 'row' | 'column'
  className?: string
}

/**
 * One answer among a few, each a bordered card (design: Import.dc.html, "Read 03/11/2026 as" and
 * "Which account is this file for?"). Arrow keys move between the cards, as in any radio group.
 */
export function ChoiceGroup({ label, choices, value, onChange, layout = 'row', className, ...aria }: ChoiceGroupProps) {
  return (
    <RadioGroup
      aria-label={aria['aria-label']}
      value={value === '' ? null : value}
      onChange={onChange}
      className={['ui-choices', layout, className].filter(Boolean).join(' ')}
    >
      {label && <Label className="ui-choices-legend">{label}</Label>}
      <div className="ui-choices-list">
        {choices.map((c) => (
          <div key={c.id} className={`ui-choice-frame ${value === c.id ? 'on' : ''}`}>
            <Radio value={c.id} className="ui-choice">
              <span className="ui-choice-mark" aria-hidden />
              <span className="ui-choice-text">
                <span className="ui-choice-label">{c.label}</span>
                {c.detail && <span className="ui-choice-detail">{c.detail}</span>}
              </span>
              {c.aside && <span className="ui-choice-aside">{c.aside}</span>}
            </Radio>
            {c.extra && value === c.id && <div className="ui-choice-extra">{c.extra}</div>}
          </div>
        ))}
      </div>
    </RadioGroup>
  )
}
