import { useTranslation } from 'react-i18next'
import type { AccountList, AccountSummary } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { convertedBalance, leftOutAccounts } from '../../lib/moneyModel'
import type { Loadable } from '../../lib/moneyData'
import { Button } from '../ui/Button'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'

interface Props {
  accounts: Loadable<AccountList>
  onAddBalance: (account: AccountSummary) => void
}

/** Every account with its balance, the combined total and the rate date, and the balance prompt. */
export function AccountsCard({ accounts, onAddBalance }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const list = accounts.data

  return (
    <section className="card" aria-labelledby="money-accounts">
      <div className="card-head">
        <h2 id="money-accounts">{t('money.accounts.title')}</h2>
      </div>
      {accounts.loading ? (
        <SkeletonGroup label={t('ui.loading')}>
          {[0, 1, 2].map((i) => (
            <div className="account-row" key={i}>
              <div className="grow">
                <Skeleton width="50%" />
                <Skeleton width="70%" />
              </div>
              <Skeleton width={80} />
            </div>
          ))}
        </SkeletonGroup>
      ) : !list ? (
        <p className="muted-line">{t('money.unavailable')}</p>
      ) : (
        <>
          <ul className="account-list">
            {list.items.map((a) => (
              <AccountRow key={a.id} account={a} approx={convertedBalance(list.total, a.id)} displayCurrency={list.total.currency} onAddBalance={onAddBalance} />
            ))}
          </ul>
          <div className="account-total">
            <div className="grow">
              <div className="strong">{t('money.accounts.total')}</div>
              {list.total.rates && <div className="caption">{t('money.accounts.rates', { date: f.date(list.total.rates.date) })}</div>}
            </div>
            <div className="strong num">{f.minor(list.total.amountMinor, list.total.currency)}</div>
          </div>
          {leftOutAccounts(list.total, list.items).map((l) => (
            <p key={l.accountId} className="footnote">
              {t(`money.leftOut.${l.reason}`, { name: l.name, currency: l.currency })}
            </p>
          ))}
        </>
      )}
    </section>
  )
}

function AccountRow({
  account: a,
  approx,
  displayCurrency,
  onAddBalance,
}: {
  account: AccountSummary
  approx: number | undefined
  displayCurrency: string
  onAddBalance: (account: AccountSummary) => void
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const bank = [a.institution !== a.name ? a.institution : null, a.type === 'credit-card' ? t('money.accounts.card') : null].filter(Boolean).join(' · ') || a.currency
  if (!a.balance) {
    return (
      <li className="account-row stacked">
        <div className="account-line">
          <div className="grow">
            <div className="strong">{a.name}</div>
            <div className="caption">{t('money.accounts.noBalanceYet', { bank })}</div>
          </div>
          <span className="pill info">{t('money.accounts.noBalance')}</span>
        </div>
        <p className="account-prompt">{t('money.accounts.prompt')}</p>
        <div>
          <Button onPress={() => onAddBalance(a)}>{t('money.accounts.addBalance')}</Button>
        </div>
      </li>
    )
  }
  return (
    <li className="account-row">
      <div className="grow">
        <div className="strong">{a.name}</div>
        <div className="caption">{t('money.accounts.updated', { bank, when: f.relative(a.lastDataDate ?? a.balance.date, { inline: true }) })}</div>
      </div>
      <div className="account-amount">
        <div className="strong num">{f.minor(a.balance.amountMinor, a.currency)}</div>
        {approx !== undefined && <div className="caption">{t('money.accounts.approx', { amount: f.minor(approx, displayCurrency) })}</div>}
      </div>
    </li>
  )
}
