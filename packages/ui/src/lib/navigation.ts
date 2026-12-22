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
  /** Settings: open the dialog that adds a mailbox. */
  addMailbox?: boolean
  /** Inbox: the email to open. */
  emailId?: string
  /** Inbox: list one mailbox's mail only. Settings: go to its row. */
  mailboxId?: string
  /** Inbox: open the importance settings. */
  importance?: boolean
}

export type Go = (view: View, intent?: Intent) => void
