# Stage 2 screens

Approved by the owner on 2026-12-11. Drawn as a design canvas in Claude from the design system in `../../system/` and exported here as the reference for the stage 2 interface tasks ([plan](../../../docs/plans/stage-2-money-interface.md), task 1).

Each `.dc.html` file is one screen. The markup is a mock-up, not code to copy: build with the design system's tokens and the headless components, and match the layout, content and states shown.

| File | Screen |
|---|---|
| `Main.dc.html` | Money on real data: summary, alerts, forecast, accounts, monthly estimate, recurring, transactions, undo toast |
| `Import.dc.html` | Import flow: drop target, column check for an unknown CSV, which account, result, files waiting in the import folder |
| `Accounts.dc.html` | Accounts: rename in place, actions menu, typed-in balance, remove with confirmation |
| `Empty.dc.html` | First launch with no account; its grey shapes are also the loading state |
| `Today.dc.html` | Today with its money parts on real data; mail stays sample data |
| `Extras.dc.html` | Command palette, update ready card, import settings |
| `Narrow.dc.html` | Money at phone width, in French and the light theme |

All amounts, names and banks in them are invented.
