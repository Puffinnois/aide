A file attached to an email: a name, unless it is a bank statement.

`components/mail/Reader.tsx` and `StatementCard.tsx`. A plain attachment is its name, kind and size, and says it was not downloaded. Images placed in the text are counted, not listed.

A statement has a state: offered (no pill), on its way, imported (`good`), check and not imported (`warning-soft`), left out. Each says what happened and what can be done; one that needs an answer opens the import dialog at its question.
