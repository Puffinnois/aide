import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, MoreHorizontal, Pencil, Receipt, Trash2, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input, Label, TextField } from 'react-aria-components'
import type { AccountSummary } from '@aide/shared'
import '../styles/money.css'
import { useSettings } from '../lib/settings'
import { useFormat } from '../lib/format'
import { useMoneyAccounts, useMoneyActions, useMoneySource } from '../lib/moneyData'
import { useMoneyMode } from '../lib/moneyMode'
import { useImporter } from '../lib/importer'
import { defaultAccountLabel } from '../lib/accountLabel'
import type { Go, Intent } from '../lib/navigation'
import { MoneyProvider } from '../components/money/MoneyProvider'
import { BalanceDialog } from '../components/money/BalanceDialog'
import { RemoveAccountDialog } from '../components/money/RemoveAccountDialog'
import { Button } from '../components/ui/Button'
import { Menu, MenuItem, MenuSeparator } from '../components/ui/Menu'
import { Skeleton, SkeletonGroup } from '../components/ui/Skeleton'

/**
 * Accounts (design: stage-2/Accounts.dc.html): every account with its balance and where the
 * balance comes from; rename in place, a typed-in balance, transactions, and removal, the one
 * action with a confirmation because the core cannot undo it.
 */
export function Accounts({ go, intent }: { go: Go; intent: Intent | null }) {
  return (
    <MoneyProvider>
      <AccountsView go={go} intent={intent} />
    </MoneyProvider>
  )
}

function AccountsView({ go, intent }: { go: Go; intent: Intent | null }) {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const { sample, today } = useMoneySource()
  const { mode } = useMoneyMode()
  const importer = useImporter()
  const accounts = useMoneyAccounts()
  const items = accounts.data?.items
  const [editing, setEditing] = useState<string | null>(null)
  const [balanceFor, setBalanceFor] = useState<string | null>(intent?.balance ? (intent.accountId ?? null) : null)
  const [removing, setRemoving] = useState<AccountSummary | null>(null)
  const target = intent?.accountId ?? null

  const byId = (id: string | null) => (id === null ? null : (items?.find((a) => a.id === id) ?? null))

  return (
    <div className="view accounts-view">
      <header className="page-head">
        <div>
          <Button variant="ghost" size="small" className="back-link" onPress={() => go('money')}>
            <ArrowLeft size={14} aria-hidden /> {t('nav.money')}
          </Button>
          <h1 className="title-with-pill">
            {t('accounts.title')}
            {sample && <span className="pill sample-pill">{t('money.sample')}</span>}
          </h1>
          <p className="lede">{t('accounts.lede')}</p>
        </div>
      </header>

      <section className="card account-manager" aria-label={t('accounts.title')}>
        {mode === 'empty' ? (
          <div className="notice flat">
            <p>{t('accounts.none')}</p>
            <Button variant="primary" onPress={importer.start}>
              {t('empty.start.choose')}
            </Button>
          </div>
        ) : accounts.loading || !items ? (
          accounts.failed ? (
            <p className="muted-line">{t('money.unavailable')}</p>
          ) : (
            <SkeletonGroup label={t('ui.loading')}>
              {[0, 1, 2].map((i) => (
                <div className="manage-row" key={i}>
                  <div className="grow">
                    <Skeleton width="30%" />
                    <Skeleton width="55%" />
                  </div>
                  <Skeleton width={90} />
                </div>
              ))}
            </SkeletonGroup>
          )
        ) : (
          <ul className="manage-list">
            {items.map((a) => (
              <ManagedAccount
                key={a.id}
                account={a}
                targeted={a.id === target}
                editing={editing === a.id}
                canRemove={!sample}
                onEdit={(on) => setEditing(on ? a.id : null)}
                onBalance={() => setBalanceFor(a.id)}
                onTransactions={() => go('money', { accountId: a.id })}
                onRemove={() => setRemoving(a)}
              />
            ))}
          </ul>
        )}
      </section>

      <BalanceDialog
        account={byId(balanceFor)}
        displayCurrency={accounts.data?.total.currency ?? settings.displayCurrency}
        rates={accounts.data?.total.rates ?? null}
        today={today}
        onClose={() => setBalanceFor(null)}
      />
      <RemoveAccountDialog account={removing} onClose={() => setRemoving(null)} />
    </div>
  )
}

/** Longer than the palette's closing animation (motion-panel, 300 ms). */
const PALETTE_CLOSED = 350

interface RowProps {
  account: AccountSummary
  targeted: boolean
  editing: boolean
  canRemove: boolean
  onEdit: (on: boolean) => void
  onBalance: () => void
  onTransactions: () => void
  onRemove: () => void
}

function ManagedAccount({ account: a, targeted, editing, canRemove, onEdit, onBalance, onTransactions, onRemove }: RowProps) {
  const { t } = useTranslation()
  const f = useFormat()
  const row = useRef<HTMLLIElement>(null)

  // Opened from the palette on this account: bring it into view and put the keyboard on it.
  // The palette gives focus back to where it was when it finishes closing, so this waits for that.
  useEffect(() => {
    if (!targeted) return
    row.current?.scrollIntoView({ block: 'center' })
    const timer = setTimeout(() => row.current?.querySelector<HTMLElement>('.manage-actions button:last-child')?.focus(), PALETTE_CLOSED)
    return () => clearTimeout(timer)
  }, [targeted])

  const card = a.type === 'credit-card'
  // A default label already ends with the number: it is not said twice.
  const ending = a.numberEnding && !a.nameIsDefault ? t('accounts.ending', { ending: a.numberEnding }) : null
  const identity = [a.institution, a.currency, card ? t('money.accounts.card') : ending].filter(
    (p): p is string => Boolean(p),
  )
  const meta = [
    ...identity,
    a.transactionCount > 0
      ? a.firstTransactionDate && !card
        ? t('accounts.countSince', { count: a.transactionCount, date: f.date(a.firstTransactionDate) })
        : t('accounts.count', { count: a.transactionCount })
      : null,
  ].filter((p): p is string => Boolean(p))

  const menu = (
    <Menu
      label={t('accounts.actionsFor', { name: a.name })}
      trigger={
        <Button variant={editing ? 'secondary' : 'ghost'} icon aria-label={t('accounts.actionsFor', { name: a.name })}>
          <MoreHorizontal size={16} aria-hidden />
        </Button>
      }
      onAction={(key) => {
        if (key === 'rename') onEdit(true)
        else if (key === 'balance') onBalance()
        else if (key === 'transactions') onTransactions()
        else if (key === 'remove') onRemove()
      }}
    >
      <MenuItem id="rename" textValue={t('accounts.rename')}>
        <Pencil size={14} aria-hidden /> {t('accounts.rename')}
      </MenuItem>
      <MenuItem id="balance" textValue={t('accounts.setBalance')}>
        <Wallet size={14} aria-hidden /> {t('accounts.setBalance')}
      </MenuItem>
      <MenuItem id="transactions" textValue={t('accounts.showTransactions')}>
        <Receipt size={14} aria-hidden /> {t('accounts.showTransactions')}
      </MenuItem>
      {canRemove && <MenuSeparator />}
      {canRemove && (
        <MenuItem id="remove" danger textValue={t('accounts.remove')}>
          <Trash2 size={14} aria-hidden /> {t('accounts.remove')}
        </MenuItem>
      )}
    </Menu>
  )

  return (
    <li ref={row} className={['manage-row', editing && 'is-editing', targeted && 'is-target'].filter(Boolean).join(' ')}>
      <div className="grow">
        {editing ? (
          <RenameField account={a} meta={identity.join(' · ')} onDone={() => onEdit(false)} />
        ) : (
          <>
            <div className="strong">{a.name}</div>
            <div className="caption">{meta.join(' · ')}</div>
            {!a.balance && <p className="account-prompt">{t(card ? 'accounts.promptCard' : 'accounts.prompt')}</p>}
          </>
        )}
      </div>
      <div className="manage-amount">
        {a.balance ? (
          <>
            <div className="strong num">{f.minor(a.balance.amountMinor, a.currency)}</div>
            <div className="caption">
              {a.balance.anchorSource === 'manual'
                ? t('accounts.typedIn', { date: f.date(a.balance.anchorDate) })
                : t('accounts.fromStatement', { date: f.date(a.balance.anchorDate) })}
            </div>
          </>
        ) : (
          <span className="pill warning">{t('money.accounts.noBalance')}</span>
        )}
      </div>
      <div className="manage-actions">
        {!a.balance && !editing && (
          <Button variant="primary" onPress={onBalance}>
            {t('money.accounts.addBalance')}
          </Button>
        )}
        {menu}
      </div>
    </li>
  )
}

/** The name field of a row being renamed: Enter saves, Escape cancels; an emptied name gives the default back. */
function RenameField({ account, meta, onDone }: { account: AccountSummary; meta: string; onDone: () => void }) {
  const { t } = useTranslation()
  const actions = useMoneyActions()
  const [value, setValue] = useState(account.name)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  const save = () => {
    const name = value.trim()
    const fallback = defaultAccountLabel(account, t)
    if (name === account.name) return onDone()
    if (name === '') {
      if (!account.nameIsDefault) actions.renameAccount(account, null, fallback)
    } else {
      actions.renameAccount(account, name.slice(0, 120), name.slice(0, 120))
    }
    onDone()
  }

  return (
    <TextField
      className="rename-field"
      value={value}
      onChange={setValue}
      aria-describedby={`rename-hint-${account.id}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          save()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onDone()
        }
      }}
    >
      <Label className="ui-field-label">{t('accounts.name')}</Label>
      <Input ref={input} className="ui-input" maxLength={120} />
      <div id={`rename-hint-${account.id}`} className="caption">
        {t('accounts.renameHint', { meta })}
      </div>
    </TextField>
  )
}
