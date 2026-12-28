A connected mailbox: its address, its state in a pill, what the state means, and the one thing to do about it.

`components/mail/MailboxesSection.tsx`. States: up to date (`good`), syncing (`accent`), sign-in needed (`warning`), cannot connect (`critical`). The sentence says why, since when, and what stays. One action per state, then "Remove".

The mark is the provider's initial, never its logo.
