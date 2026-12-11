import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountSummary } from '@aide/shared'
import { useMoneyActions } from '../../lib/moneyData'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { Dialog } from '../ui/Dialog'

/**
 * "Remove Livret A?" (design: Accounts.dc.html): the one confirmation in Aide, because the core
 * deletes the account's transactions, balances and alerts with no undo. The button stays off
 * until the box is ticked; the request carries the core's explicit `confirm=true`.
 */
export function RemoveAccountDialog({ account, onClose }: { account: AccountSummary | null; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog role="alertdialog" isOpen={account !== null} onOpenChange={(open) => !open && onClose()} title={account ? t('accounts.removeTitle', { name: account.name }) : ''}>
      {account && <RemoveForm key={account.id} account={account} onClose={onClose} />}
    </Dialog>
  )
}

function RemoveForm({ account, onClose }: { account: AccountSummary; onClose: () => void }) {
  const { t } = useTranslation()
  const actions = useMoneyActions()
  const [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const remove = () => {
    if (!understood || busy) return
    setBusy(true)
    setFailed(false)
    actions.removeAccount(account).then(onClose, () => {
      setBusy(false)
      setFailed(true)
    })
  }

  return (
    <>
      <p className="ui-dialog-description">{t('accounts.removeBody', { count: account.transactionCount })}</p>
      <Checkbox isSelected={understood} onChange={setUnderstood}>
        {t('accounts.removeCheck')}
      </Checkbox>
      {failed && (
        <p className="field-error" role="alert">
          {t('accounts.removeFailed')}
        </p>
      )}
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onClose} autoFocus>
          {t('accounts.keep')}
        </Button>
        <Button variant="danger" isDisabled={!understood || busy} onPress={remove}>
          {t('accounts.removeConfirm')}
        </Button>
      </div>
    </>
  )
}
