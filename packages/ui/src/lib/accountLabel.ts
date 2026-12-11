// What an account is called on screen. A name the user gave (or the file gave) is shown as it is.
// A name an import made up from the bank's name ("BPCE (Banque Populaire, Caisse d'Épargne)
// …4417") is long and in no language: the interface shows the account's type and the end of its
// number instead, in the user's language ("Current account ••• 4417").
import type { TFunction } from 'i18next'
import type { AccountSummary } from '@aide/shared'

type Labelled = Pick<AccountSummary, 'name' | 'nameIsDefault' | 'type' | 'numberEnding'>

export function defaultAccountLabel(a: Pick<AccountSummary, 'type' | 'numberEnding'>, t: TFunction): string {
  const kind = t(`accountLabel.${a.type}`)
  return a.numberEnding ? t('accountLabel.withNumber', { kind, ending: a.numberEnding }) : kind
}

export function accountLabel(a: Labelled, t: TFunction): string {
  return a.nameIsDefault ? defaultAccountLabel(a, t) : a.name
}

/** The accounts with `name` replaced by the label to show. `nameIsDefault` still tells which ones. */
export function withAccountLabels<T extends Labelled>(items: readonly T[], t: TFunction): T[] {
  return items.map((a) => (a.nameIsDefault ? { ...a, name: defaultAccountLabel(a, t) } : a))
}
