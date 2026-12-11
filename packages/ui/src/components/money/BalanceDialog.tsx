import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Form, Input, Label, Text, TextField } from 'react-aria-components'
import { convertMinor, isIsoDate, parseMinor, type AccountSummary, type ExchangeRates } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useMoneyActions } from '../../lib/moneyData'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'

interface Props {
  account: AccountSummary | null
  /** The display currency and the rates the total uses, for the "≈" preview. */
  displayCurrency: string
  rates: ExchangeRates | null
  today: string
  onClose: () => void
}

/**
 * The typed-in balance (design: Accounts.dc.html, "Balance of Visa card"): an amount and the day
 * it is the balance at the end of. Stage 2 core has no way to remove a typed-in balance, so there
 * is no undo; typing another one for the same day replaces it.
 */
export function BalanceDialog({ account, displayCurrency, rates, today, onClose }: Props) {
  const { t } = useTranslation()
  return (
    <Dialog
      isOpen={account !== null}
      onOpenChange={(open) => !open && onClose()}
      title={account ? t('money.balance.title', { account: account.name }) : ''}
    >
      {account && <BalanceForm key={account.id} account={account} displayCurrency={displayCurrency} rates={rates} today={today} onClose={onClose} />}
    </Dialog>
  )
}

function BalanceForm({ account, displayCurrency, rates, today, onClose }: Omit<Props, 'account'> & { account: AccountSummary }) {
  const { t } = useTranslation()
  const f = useFormat()
  const actions = useMoneyActions()
  const card = account.type === 'credit-card'
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const dateId = useId()

  const parsed = parseMinor(amount, account.currency)
  // A card's balance is a debt: the user types what they owe, the core stores it negative.
  const balanceMinor = parsed.ok ? (card ? -Math.abs(parsed.minor) : parsed.minor) : null
  const dateOk = isIsoDate(date) && date <= today
  const approx =
    balanceMinor !== null && account.currency !== displayCurrency ? convertMinor(balanceMinor, account.currency, displayCurrency, rates) : undefined
  const example = f.minor(84215, account.currency).replace(/[^\d.,\s  ]/g, '').trim()

  const preview =
    balanceMinor === null
      ? null
      : card
        ? approx !== undefined
          ? t('money.balance.previewCardConverted', { amount: f.minor(approx, displayCurrency) })
          : t('money.balance.previewCard')
        : approx !== undefined
          ? t('money.balance.previewConverted', { account: account.name, amount: f.minor(approx, displayCurrency) })
          : t('money.balance.preview', { account: account.name })

  const submit = () => {
    setTried(true)
    if (balanceMinor === null || !dateOk || saving) return
    setSaving(true)
    actions
      .setBalance(account.id, account.name, { date, amountMinor: balanceMinor })
      .then(onClose)
      .catch(() => setSaving(false))
  }

  return (
    <Form
      className="balance-form"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <p className="ui-dialog-description">{t(account.balance ? 'money.balance.introUpdate' : 'money.balance.intro')}</p>
      <TextField
        className="field"
        value={amount}
        onChange={setAmount}
        isInvalid={tried && balanceMinor === null}
        autoFocus
        inputMode="decimal"
      >
        <Label className="ui-field-label">{card ? t('money.balance.owed') : t('money.balance.amount')}</Label>
        <div className="field-row">
          <Input className="ui-input num" />
          <span className="field-suffix">{account.currency}</span>
        </div>
        <Text slot="description" className="field-hint">
          {tried && balanceMinor === null
            ? t('money.balance.invalid', { example })
            : card
              ? t('money.balance.owedHint')
              : t('money.balance.negativeHint')}
        </Text>
      </TextField>
      <div className="field">
        <label className="ui-field-label" htmlFor={dateId}>
          {t('money.balance.date')}
        </label>
        <input
          id={dateId}
          className="ui-input"
          type="date"
          value={date}
          max={today}
          required
          onChange={(e) => setDate(e.target.value)}
          aria-invalid={tried && !dateOk}
        />
        {tried && !dateOk && <span className="field-hint">{t('money.balance.invalidDate')}</span>}
      </div>
      {preview && <p className="balance-preview">{preview}</p>}
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onClose}>
          {t('money.balance.cancel')}
        </Button>
        <Button variant="primary" type="submit" isDisabled={saving}>
          {t('money.balance.save')}
        </Button>
      </div>
    </Form>
  )
}
