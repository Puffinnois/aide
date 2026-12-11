import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMoneyActions, useMoneyMerchants } from '../../lib/moneyData'
import { useDebounced } from '../../lib/useDebounced'
import { Button } from '../ui/Button'
import { ComboBox } from '../ui/ComboBox'
import { Dialog } from '../ui/Dialog'

interface Props {
  /** The merchant to fold into another, or null when closed. */
  merchant: { id: string; name: string } | null
  onClose: () => void
}

/**
 * "These two are the same merchant": the user picks the merchant this one is, and it is folded
 * into that one. Undone from the toast (the core detaches it again).
 */
export function MergeDialog({ merchant, onClose }: Props) {
  const { t } = useTranslation()
  return (
    <Dialog
      isOpen={merchant !== null}
      onOpenChange={(open) => !open && onClose()}
      title={merchant ? t('money.merge.title', { merchant: merchant.name }) : ''}
      description={t('money.merge.intro')}
    >
      {merchant && <MergeForm key={merchant.id} merchant={merchant} onClose={onClose} />}
    </Dialog>
  )
}

function MergeForm({ merchant, onClose }: { merchant: { id: string; name: string }; onClose: () => void }) {
  const { t } = useTranslation()
  const actions = useMoneyActions()
  const [input, setInput] = useState('')
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null)
  const typed = useDebounced(input.trim())
  const list = useMoneyMerchants({ q: typed.length > 0 && typed !== selected?.name ? typed : undefined, limit: 20 })
  const options = (list.data?.items ?? [])
    .filter((m) => m.id !== merchant.id)
    .map((m) => ({
      id: m.id,
      label: m.name,
      hint: m.category ? t(`category.${m.category}`) : t('money.tx.uncategorised'),
    }))

  return (
    <>
      <ComboBox
        label={t('money.merge.field')}
        placeholder={t('money.merge.placeholder')}
        options={options}
        inputValue={input}
        onInputChange={(v) => {
          setInput(v)
          if (selected && v !== selected.name) setSelected(null)
        }}
        selected={selected?.id ?? null}
        onSelect={(id) => {
          const m = options.find((o) => o.id === id)
          setSelected(m ? { id: m.id, name: m.label } : null)
          if (m) setInput(m.label)
        }}
        empty={t('money.merge.none')}
        autoFocus
      />
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onClose}>
          {t('money.merge.cancel')}
        </Button>
        <Button
          variant="primary"
          isDisabled={!selected}
          onPress={() => {
            if (!selected) return
            actions.mergeMerchant(selected, merchant)
            onClose()
          }}
        >
          {t('money.merge.confirm')}
        </Button>
      </div>
    </>
  )
}
