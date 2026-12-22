# Stage 3 screens

Approved by the owner on 2026-12-21. Drawn as a design canvas in Claude from the design system in `../../system/` and exported here as the reference for the stage 3 interface tasks ([plan](../../../docs/plans/stage-3-email.md), task 1).

Each `.dc.html` file is one screen. The markup is a mock-up, not code to copy: build with the design system's tokens and the headless components, and match the layout, content and states shown.

| File | Screen |
|---|---|
| `Main.dc.html` | Inbox on real mail: the "Important" and "Not sorted" groups, the reader (sender, date, text, links with their host, attachments by name), sender rules, handled with undo |
| `Filtered.dc.html` | The filtered-out list with the reason on each message, "Show it anyway", the importance settings: category switches and sender rules |
| `Statement.dc.html` | A statement attachment: imported from a bank sender, offered from another sender, a file that could not be imported, the import history naming the email |
| `Mailboxes.dc.html` | Mailboxes in Settings: the four states (up to date, syncing, sign-in needed, cannot connect), what Aide keeps, the Microsoft application id |
| `AddMailbox.dc.html` | The add dialog step by step (provider, Gmail app password with help and an error, Outlook sign-in in the browser, another provider, added) and the removal confirmation |
| `Today.dc.html` | Today with its mail parts on real data; reminders stay sample data |
| `Empty.dc.html` | No mailbox yet, sample mail, the first sync in progress, nothing important, the loading shape |
| `Narrow.dc.html` | Inbox at phone width, in French and the light theme |

Choices these screens settle:

- With no model there is no recap: a row shows the first line of the message.
- Today lists mail only from senders the user always shows; unsorted mail is a count.
- A mailbox that needs a sign-in, or cannot connect, is a "Check" item on Today.
- Automated updates are shown (not sorted) by default; newsletters and promotions are filtered out.

All names, addresses, banks and messages in them are invented.
