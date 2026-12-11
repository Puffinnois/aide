// The views and what a view is asked to do when it opens: the palette and the account menu
// open a view on one account, with its balance dialog or its transactions.

export type View = 'today' | 'inbox' | 'money' | 'reminders' | 'accounts' | 'settings'

export interface Intent {
  /** The account the view opens on: its row on Accounts, its transactions on Money. */
  accountId?: string
  /** Accounts: open the balance dialog of `accountId`. */
  balance?: boolean
  /** Settings: open the import folder field. */
  editFolder?: boolean
}

export type Go = (view: View, intent?: Intent) => void
