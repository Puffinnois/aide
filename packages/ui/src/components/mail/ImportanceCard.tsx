import { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MAIL_CATEGORIES, type Contact, type MailOverview } from '@aide/shared'
import { useImportance, useMailActions } from '../../lib/mailData'
import { formatCount } from '../../lib/mailboxModel'
import { checkRuleSender, RULE_CHOICES, ruleNote, rulesOf, type RuleChoice } from '../../lib/mailModel'
import { Button } from '../ui/Button'
import { Select } from '../ui/Select'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { Switch } from '../ui/Switch'
import { MailField } from './fields'

/** What is shown and what is set aside: the category switches, then the rules (design: stage-3/Filtered.dc.html). */
export function ImportanceCard({ overview, onClose }: { overview: MailOverview | undefined; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const actions = useMailActions()
  const { rules, show } = useImportance()
  const heading = useRef<HTMLHeadingElement>(null)
  const id = useId()

  // It can open below the email being read: the focus brings it into view.
  useEffect(() => heading.current?.focus(), [])

  return (
    <section className="card importance" aria-labelledby={`${id}-title`}>
      <div className="importance-head">
        <div className="grow">
          <h2 id={`${id}-title`} className="title-heading" ref={heading} tabIndex={-1}>
            {t('inbox.importance.title')}
          </h2>
          <p className="settings-detail">{t('inbox.importance.intro')}</p>
        </div>
        <Button variant="ghost" size="small" icon aria-label={t('inbox.importance.close')} onPress={onClose}>
          <X size={16} aria-hidden />
        </Button>
      </div>

      {show && overview ? (
        <div>
          <div className="importance-switches" role="group" aria-label={t('inbox.importance.switches')}>
            {MAIL_CATEGORIES.map((c) => (
              <div className="importance-switch" key={c}>
                <Switch isSelected={show[c]} onChange={(on) => actions.setSwitch({ [c]: on })} aria-label={t(`inbox.importance.show.${c}`)} aria-describedby={`${id}-${c}`}>
                  <span className="strong">{t(`inbox.importance.name.${c}`)}</span>
                </Switch>
                <p className="caption" id={`${id}-${c}`}>
                  {t(show[c] ? 'inbox.importance.shownCount' : 'inbox.importance.filteredCount', { n: formatCount(overview.categories[c], i18n.language) })}
                </p>
              </div>
            ))}
          </div>
          <p className="caption importance-period">{t('inbox.importance.period', { days: overview.filteredDays })}</p>
        </div>
      ) : (
        <Shapes />
      )}

      <div>
        <h3 id={`${id}-rules`} className="importance-rules-title">{t('inbox.importance.rules')}</h3>
        {!rules ? (
          <Shapes />
        ) : rules.length === 0 ? (
          <p className="settings-detail">{t('inbox.importance.noRules')}</p>
        ) : (
          <ul className="rule-list" aria-labelledby={`${id}-rules`}>
            {rules.map((c) => (
              <RuleRow key={c.id} contact={c} onRemove={() => actions.removeRule(c)} />
            ))}
          </ul>
        )}
      </div>
      <AddRule rules={rules ?? []} />
    </section>
  )
}

function Shapes() {
  const { t } = useTranslation()
  return (
    <SkeletonGroup label={t('ui.loading')}>
      <Skeleton width="60%" />
      <Skeleton width="80%" />
    </SkeletonGroup>
  )
}

function RuleRow({ contact, onRemove }: { contact: Contact; onRemove: () => void }) {
  const { t } = useTranslation()
  const note = ruleNote(t, contact)
  return (
    <li className="rule-row">
      <div className="rule-text">
        <div className="strong">{contact.value}</div>
        {note && <div className="caption">{note}</div>}
      </div>
      <div className="rule-end">
        {rulesOf(contact).map((r) => (
          <span key={r} className={`pill ${r === 'never-show' ? 'info' : 'accent'}`}>
            {t(`inbox.importance.pill.${r}`)}
          </span>
        ))}
        <Button variant="ghost" size="small" onPress={onRemove} aria-label={t('inbox.importance.removeLabel', { sender: contact.value })}>
          {t('inbox.importance.remove')}
        </Button>
      </div>
    </li>
  )
}

function AddRule({ rules }: { rules: readonly Contact[] }) {
  const { t } = useTranslation()
  const actions = useMailActions()
  const [text, setText] = useState('')
  const [choice, setChoice] = useState<RuleChoice>('always-show')
  const [problem, setProblem] = useState<'empty' | 'invalid' | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const add = () => {
    const checked = checkRuleSender(text)
    if ('problem' in checked) {
      setProblem(checked.problem)
      input.current?.focus()
      return
    }
    const { sender } = checked
    const known = rules.find((c) => c.value === sender) ?? null
    actions.setRule({ sender, label: known?.name ?? sender, choice, on: true, known })
    setText('')
  }
  return (
    <form
      className="rule-form"
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        add()
      }}
    >
      <MailField
        className="rule-sender"
        label={t('inbox.importance.sender')}
        placeholder={t('inbox.importance.placeholder')}
        inputRef={input}
        value={text}
        onChange={(v) => {
          setText(v)
          setProblem(null)
        }}
        problem={problem ? t(`inbox.importance.${problem}`) : undefined}
      />
      <Select
        className="field-select rule-choice"
        label={t('inbox.importance.rule')}
        value={choice}
        options={RULE_CHOICES.map((r) => ({ id: r, label: t(`inbox.importance.pill.${r}`) }))}
        onChange={(r) => setChoice(RULE_CHOICES.find((c) => c === r) ?? 'always-show')}
      />
      <Button type="submit">{t('inbox.importance.add')}</Button>
    </form>
  )
}
