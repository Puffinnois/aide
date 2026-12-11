import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Dialog as AriaDialog, DialogTrigger, ListBox, ListBoxItem, type Key } from 'react-aria-components'
import { CATEGORIES, type Category, type TransactionListItem } from '@aide/shared'
import { useMoneyActions } from '../../lib/moneyData'
import { Button } from '../ui/Button'
import { Popover } from '../ui/Popover'
import { Segmented } from '../ui/Segmented'

/**
 * A transaction's category, and the choice of setting it for this payment only or for its
 * merchant, past payments included (design: the category button in the transactions table).
 * A payment's own choice can be withdrawn, so it follows its merchant again.
 */
export function CategoryPicker({ tx, compact = false }: { tx: TransactionListItem; compact?: boolean }) {
  const { t } = useTranslation()
  const actions = useMoneyActions()
  const merchant = tx.merchantId !== null && tx.merchantName !== null ? { id: tx.merchantId, name: tx.merchantName } : null
  const [scope, setScope] = useState<'merchant' | 'one'>(merchant && !tx.categoryByUser ? 'merchant' : 'one')
  const name = tx.merchantName ?? tx.description
  const label = tx.uncategorised ? t('money.tx.uncategorised') : t(`category.${tx.category}`)

  const apply = (category: Category) => {
    if (scope === 'merchant' && merchant) actions.setMerchantCategory(merchant.id, merchant.name, category)
    else actions.setTransactionCategory(tx, category)
  }

  return (
    <DialogTrigger>
      <Button
        size="small"
        variant={compact ? 'ghost' : 'secondary'}
        className={['category-button', tx.uncategorised && 'is-uncategorised', compact && 'compact'].filter(Boolean).join(' ')}
        aria-label={`${t('money.category.label', { name })}: ${label}`}
      >
        {label}
        <ChevronDown size={13} aria-hidden />
      </Button>
      <Popover placement="bottom start">
        <AriaDialog className="category-picker" aria-label={t('money.category.label', { name })}>
          {({ close }) => (
            <>
              {merchant && (
                <div className="category-scope">
                  <span className="ui-field-label">{t('money.category.scope')}</span>
                  <Segmented
                    label={t('money.category.scope')}
                    value={scope}
                    onChange={(v) => setScope(v === 'one' ? 'one' : 'merchant')}
                    options={[
                      { id: 'merchant', label: t('money.category.scopeMerchant', { merchant: merchant.name }) },
                      { id: 'one', label: t('money.category.scopeOne') },
                    ]}
                  />
                </div>
              )}
              <ListBox
                aria-label={t('money.category.label', { name })}
                className="ui-listbox category-list"
                selectionMode="single"
                selectedKeys={tx.uncategorised ? [] : [tx.category]}
                onSelectionChange={(keys: 'all' | Set<Key>) => {
                  if (keys === 'all') return
                  const [key] = keys
                  const category = CATEGORIES.find((c) => c === key)
                  if (!category) return
                  apply(category)
                  close()
                }}
                autoFocus
              >
                {CATEGORIES.map((c) => (
                  <ListBoxItem key={c} id={c} className="ui-option" textValue={t(`category.${c}`)}>
                    {t(`category.${c}`)}
                  </ListBoxItem>
                ))}
              </ListBox>
              {tx.categoryByUser && merchant && (
                <div className="category-foot">
                  <Button
                    variant="ghost"
                    size="small"
                    onPress={() => {
                      actions.setTransactionCategory(tx, null)
                      close()
                    }}
                  >
                    {t('money.category.withdraw', { merchant: merchant.name })}
                  </Button>
                </div>
              )}
            </>
          )}
        </AriaDialog>
      </Popover>
    </DialogTrigger>
  )
}
