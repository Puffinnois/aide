# Aide: design spec

Status: accepted 2026-12-10. Stages 0, 1 and 2 are built (§19, §20, §21); everything else is planned. Decisions on the points that were open are in §18.

## 1. What Aide is

Aide is a personal secretary that runs on your own computer. It reads your email and your bank transactions, tells you only what deserves your attention, prepares the follow-ups (reminders, reply drafts, later calendar events), and answers questions about your admin life.

It is open source and self-hosted. Each person runs their own copy with their own credentials. The project never operates a server that holds anyone's data.

## 2. Principles

1. **Local first.** All data lives in one encrypted database on the user's machine. The only outbound traffic is to the user's mail server, Microsoft's sign-in service when an Outlook mailbox signs in (§8.1), their chosen LLM provider, any connector they enable, the check for a new version of Aide (§12.1), and, only when the user's accounts use more than one currency, the European Central Bank's daily exchange rates (§7.8).
2. **Code does the maths, the model does the language.** Money analysis is deterministic and uses no LLM. The model interprets text, judges importance, drafts, and answers questions.
3. **Frugal by design.** The model runs when something new arrives or when the user asks, never on a loop. Every result is stored and never recomputed. A daily budget is enforced and visible.
4. **Nothing consequential without approval.** Aide never moves money. Every outward action goes through an approval queue unless the user has raised the autonomy level for that specific capability.
5. **Email is untrusted input.** Text from outside can try to instruct the model. The components that read it have no tools that act.
6. **Legible memory.** Everything Aide believes about the user is a readable record the user can edit or delete.
7. **Works with a file.** Every feature must work for a user whose only bank integration is importing a statement file.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Distribution | Public open-source project, self-hosted |
| Email | IMAP for every provider (Outlook personal and Gmail are the first two tested) |
| Bank data | File import is the default path; aggregators are optional connector plugins |
| Runtime | A background service on the user's own computer, no paid server |
| LLM | Provider-agnostic, including local models; usage must stay low |
| Autonomy | Per-capability levels |
| Stack | TypeScript throughout: Node core, Electron shell, React interface |
| Method | One major stage per session; an orchestrator session briefs Opus sub-sessions; design work goes through Claude Design |

## 4. Out of scope

- Moving money, paying bills, placing trades.
- Logging in to bank websites on the user's behalf.
- A hosted or multi-user version.
- A mobile app. Phone reach comes later through notifications (§12).
- Markets and calendar in the first five stages. Both are stage 6.

## 5. Architecture

```
┌────────────────────────── Electron shell ──────────────────────────┐
│ tray · start at login · native notifications · OS keychain · window │
└──────────────┬──────────────────────────────────────┬──────────────┘
               │ spawns                               │ loads
┌──────────────▼──────────────┐        ┌──────────────▼──────────────┐
│ Core service (Node)          │◄──────►│ Interface (React)            │
│ API on 127.0.0.1 + token     │  HTTP  │ Today · Inbox · Money ·      │
│                              │  + WS  │ Reminders · Memory · Settings│
│ connectors → import → store  │        └─────────────────────────────┘
│ analysis · triage · agent    │
│ scheduler · approvals        │
│        │                     │
│  encrypted SQLite            │
└──────────────────────────────┘
```

### 5.1 Packages

One repository with npm workspaces:

| Package | Role |
|---|---|
| `packages/shared` | Types, API contract (zod schemas), date and money helpers |
| `packages/core` | Service: database, connectors, import, analysis, triage, agent, scheduler |
| `packages/ui` | React interface, built with Vite |
| `packages/shell` | Electron: window, tray, autostart, notifications, keychain |
| `packages/connectors-*` | Optional connector plugins, one package each |

### 5.2 Process model

- The core runs as an Electron utility process started by the shell. It also runs standalone (`aide-core serve`) so it can later live on a home device.
- The core exposes an HTTP and WebSocket API bound to `127.0.0.1` on a random port. Every request carries a per-launch secret token. The interface is the only client.
- The API contract is defined once in `shared` as zod schemas. Core validates with them; the interface derives its types from them.
- Closing the window leaves the core running in the tray. Quitting from the tray stops it.

### 5.3 Storage

- SQLite through `better-sqlite3-multiple-ciphers`, encrypted with SQLCipher.
- The database key is 256 random bits, stored through Electron `safeStorage` (Keychain, DPAPI, libsecret). In standalone mode, or when no keychain exists, the key is derived from a passphrase with Argon2id and the user types it at start.
- Mail passwords, OAuth refresh tokens and LLM API keys are stored the same way, never in the database in clear and never in config files.
- Schema changes are numbered SQL migrations run at start.

## 6. Data model

| Table | Holds |
|---|---|
| `accounts` | Bank accounts: name, institution, currency, bank profile id |
| `transactions` | Date, amount, raw description, merchant id, category, source, fingerprint |
| `balance_anchors` | Known balances at a date (from statements, alert emails, or typed in) |
| `import_runs` | One row per imported file or sync: source, counts, errors |
| `bank_profiles` | Per-bank parsing profile: format, column mapping, date and number conventions |
| `merchants` | Normalised payee, aliases, default category, user notes |
| `recurring` | Detected recurring series and their state |
| `alerts` | Detected issues, severity, status (open, dismissed, resolved) |
| `mailboxes` | IMAP account settings and sync cursors |
| `emails` | Headers, plain-text body, triage result, status |
| `contacts` | Senders: role, importance override, notes |
| `reminders` | Title, due date, source link, done state |
| `memory` | Profile facts, preferences and learned rules (§10) |
| `feedback` | Every user correction, with what it corrected |
| `actions` | Approval queue and audit log (§11) |
| `llm_usage` | One row per model call: purpose, model, tokens, cost |
| `jobs` | Scheduler state and last-run times |

Amounts are stored as integer minor units with a currency code. Dates are ISO strings; timestamps are UTC.

## 7. Money

### 7.1 Ways transactions arrive

In order of how much I expect each to be used:

1. **Watched folder.** The core watches a folder the user chooses (default `~/Aide/Import`, with an option to also watch Downloads). A statement file that appears there is imported with no clicks. Processed files move to an `Imported` subfolder.
2. **Drag and drop** onto the window, or a file picker.
3. **Statement attachments in email.** When a message from a known bank sender carries a statement file, it is imported automatically.
4. **Bank alert emails.** Many banks email on each card payment, transfer or low balance. A parser turns these into provisional transactions and balance anchors, so the picture stays current between imports. A provisional transaction is replaced when the same one arrives in a file.
5. **Connector plugins** (stage 6).

### 7.2 Formats

| Format | Notes |
|---|---|
| OFX, QFX | Preferred: carries account id, balances and a stable transaction id |
| CAMT.053 | Common for European banks |
| QIF | Legacy, no ids |
| CSV | Needs a bank profile (§7.3) |
| PDF statements | Stage 6, through a model-assisted extractor, because layouts vary too much for rules |

### 7.3 Bank profiles

A profile tells the importer how to read one bank's CSV: delimiter, encoding, header row, which column is which, date format, decimal separator, sign convention.

- On the first import of an unknown CSV, Aide infers the mapping from the header and the first rows. Heuristics go first; if they are not confident, one small model call proposes the mapping.
- The user sees a preview ("is this the date, this the amount?") and confirms once. The profile is saved and later imports from that bank are silent.
- Profiles are plain JSON. A `profiles/` folder in the repository collects community profiles by country and bank, shipped with the app.
- French and Canadian conventions are first-class from day one: decimal comma, `DD/MM/YYYY`, separate debit and credit columns, Latin-1 files.

### 7.4 Deduplication

Users will re-export overlapping periods, so imports must be idempotent.

- With a bank-supplied id (OFX `FITID`), that id is the identity, as long as the bank keeps it unique and stable. Real exports do not always: see §20 for the matching that was built.
- Without one, the fingerprint is account, date, amount, normalised description, and the occurrence index among identical rows that day. The index keeps two genuine identical payments on one day distinct.
- An import reports new, already known and conflicting rows.

### 7.5 Balances

A statement balance, an alert email or a typed-in figure creates a balance anchor. The balance at any date is the nearest anchor plus or minus the transactions between. If two anchors disagree with the transactions between them, Aide flags a gap ("about 3 days of transactions seem to be missing").

### 7.6 Categories and merchants

1. Raw descriptions are normalised into a merchant (strip card suffixes, dates, city codes).
2. A built-in rule table covers common payees.
3. The user's own corrections become merchant rules and always win.
4. Merchants still unknown are sent to the small model in one batch, once per merchant, never per transaction.

### 7.7 Analysis

All deterministic, ported from the prototype's `finance.ts` with tests:

- **Recurring detection:** monthly at first, then weekly, quarterly and yearly.
- **Missed payment:** an expected charge has not appeared past a grace period.
- **Unfamiliar payment:** a new merchant with an amount well above the user's usual spend.
- **Duplicate charge:** identical payments close together.
- **Price change:** a recurring charge moved.
- **Low balance:** the projected balance falls below the user's safety buffer.
- **Forecast:** known recurring items on their usual dates, plus average day-to-day spend.
- **Monthly estimate:** committed payments plus a rolling average of the rest, by category.
- **Staleness:** an account has had no new data for longer than its usual rhythm.

Each alert has a lifecycle (open, dismissed, resolved) and resolves itself when the data changes, for example when the missing payment appears.

### 7.8 Currencies

Each account keeps its own currency. Analysis runs per account. A combined total in a display currency uses the European Central Bank's daily reference rates, fetched at most once a day and only when an account's currency differs from the display currency, with the rate date shown (§21).

## 8. Email

### 8.1 Connector

- Library: `imapflow`.
- Two sign-in modes:
  - **Password or app password.** Gmail (with an app password), Fastmail, iCloud, most others.
  - **OAuth 2.** Required for Outlook personal accounts, which no longer accept passwords over IMAP. The user signs in with Microsoft in their browser; Aide stores the refresh token. This needs a Microsoft application id for the project, which is free to register.
- Aide asks for read access. It marks nothing as read and moves nothing unless the user later enables those capabilities.

### 8.2 Sync

- First run backfills the last 30 days of the inbox (configurable).
- After that, IMAP IDLE delivers new mail as it arrives; a poll every 15 minutes is the fallback.
- Aide stores headers and the plain-text body (HTML converted to text). Attachments are not stored, except bank statements, which go to the importer.
- The cursor is the folder's UID validity and last UID, so a restart resumes exactly.

### 8.3 Triage pipeline

Each message passes through these stages and stops at the first that decides. Stages 0 and 1 cost nothing.

| Stage | What | Cost |
|---|---|---|
| 0. Headers | Bulk mail markers (`List-Unsubscribe`, `Precedence: bulk`), known no-reply patterns | None |
| 1. Memory | Sender overrides (always or never show), learned rules, known bank senders routed to the money parser | None |
| 2. Small model | One structured call per batch of messages: category, importance with a reason, a two-sentence recap, extracted dates and amounts, suggested actions | Low |
| 3. Strong model | Only on demand: drafting a reply, or a question in chat | Per use |

- Stage 2 batches messages and runs at most every few minutes, or immediately when a message comes from a sender the user marked as important.
- The stage 2 output is validated against a schema and stored on the email row. It is never recomputed unless the user asks.
- "Important" is the user's definition: category switches, sender overrides, and preferences written in plain language ("anything from my landlord"). Preferences are included in the stage 2 prompt.
- Every correction ("this was not important") is recorded in `feedback` and feeds memory (§10).

### 8.4 Links between email and money

An email about a payment is matched to the related alert or recurring item by merchant and amount. The prototype shows the idea: the insurer's "payment failed" email and the missing-payment alert appear as one item.

## 9. The model layer

### 9.1 Provider interface

```ts
interface LlmProvider {
  id: string
  complete(req: {
    role: 'triage' | 'reasoning'
    system: string
    messages: Message[]
    tools?: ToolDef[]
    schema?: JsonSchema      // structured output
    maxOutputTokens: number
  }): AsyncIterable<LlmEvent>  // text deltas, tool calls, usage, stop
}
```

Two providers ship first:

- **Anthropic**, through the official SDK. Defaults: Claude Haiku 5.5 for triage, Claude Opus 5.5 for reasoning.
- **OpenAI-compatible**, which covers OpenAI, Mistral, OpenRouter and local servers such as Ollama and LM Studio.

The user assigns a model to each role. Running both roles on a local model costs nothing and sends nothing off the machine.

### 9.2 Budget

- The user sets a daily budget (default small). Every call writes to `llm_usage` with its token counts and estimated cost.
- A meter in the interface shows today's spend, the split by purpose, and the monthly total.
- At 80 % the daily briefing is shortened. At 100 % background model work pauses until the next day; email still arrives and is filtered by stages 0 and 1, and chat asks before going over.
- Prompt caching is used where the provider supports it: the stable instructions and tool list come first, changing content last.

### 9.3 Prompt injection

- Stage 2 has no tools. Its output is data in a fixed schema, so an email cannot make it do anything.
- In chat, email bodies are passed as quoted data with an explicit note that they are untrusted.
- Tools that act (§11) never execute directly from a model call that had untrusted text in context; they create an approval item instead, regardless of the autonomy level.

## 10. The agent

### 10.1 Where an agent is and is not used

| Job | Shape |
|---|---|
| Email triage | Pipeline, one structured call per batch |
| Merchant categorisation | Pipeline, one call per batch of new merchants |
| CSV mapping | One call, only when heuristics fail |
| Daily briefing | One call over a prepared digest, no tools |
| Chat ("Ask Aide") | Agent loop with tools |
| Reply drafting | One call with the thread and relevant memory |

### 10.2 Tools

Read tools return compact, already-computed results. The model does not do arithmetic over raw rows.

| Tool | Returns |
|---|---|
| `get_overview` | Balances, open alerts, counts of important mail and due reminders |
| `search_transactions` | Filter by account, date range, merchant, category, amount; totals included |
| `get_recurring` | Recurring payments and income with next dates |
| `get_forecast` | Projected balance per account, lowest point, the events causing it |
| `get_spending_summary` | Monthly estimate by category; comparison between periods |
| `search_emails` | Filter by sender, date, category, text; returns recaps |
| `get_email` | One message in full |
| `list_reminders` | Open and recent reminders |
| `recall_memory` | Search the user's memory records |

Acting tools, each tied to a capability in §11:

| Tool | Effect |
|---|---|
| `create_reminder` | Adds a reminder |
| `draft_reply` | Saves a draft in Aide (not in the mailbox) |
| `propose_memory` | Suggests a new preference or fact for the user to confirm |
| `set_category` | Recategorises a merchant |
| `dismiss_alert` | Marks an alert as handled |

Later stages add `create_calendar_event`, `send_reply`, `archive_email`.

### 10.3 Context given on every chat turn

- A short core profile from memory (§10.4), a few hundred tokens.
- Today's date, the user's locale and currencies.
- The result of `get_overview`.
- Everything else is fetched by tool when needed.

### 10.4 Memory

Four kinds of record in one table, each with a source and a last-confirmed date:

| Kind | Examples | Who writes it |
|---|---|---|
| **Profile** | Accounts, salary day, rent amount, who the landlord and accountant are | User at setup; Aide proposes from data |
| **Preference** | "Anything from my landlord is important", "ignore gym newsletters", "reply in French to French senders" | User, in plain language |
| **Entity note** | "PRLV SEPA 8842 is my gym", "this sender is my insurer" | User corrections; Aide proposes |
| **Learned rule** | "You dismissed 5 messages from this sender: hide them?" | Aide proposes from `feedback`; user confirms |

- Aide never writes a memory silently. Proposals appear in the Memory page and in the daily briefing; the user accepts, edits or rejects.
- A weekly job reads recent `feedback` and proposes learned rules. That is one small model call per week.
- The Memory page lists everything, grouped by kind, with edit and delete on every row and a "forget everything" control.
- Profile and preferences are always in context. Entity notes and learned rules are applied by code in triage and import, and reachable by `recall_memory` in chat.

## 11. Autonomy and approvals

Each capability has its own level:

| Level | Meaning |
|---|---|
| Off | Aide never does or suggests this |
| Suggest | Aide shows a suggestion; the user performs it |
| Ask | Aide prepares the action and waits for one-click approval |
| Auto | Aide does it and logs it |

| Capability | Default | Highest allowed |
|---|---|---|
| Create reminders | Auto | Auto |
| Recategorise merchants | Ask | Auto |
| Dismiss alerts | Suggest | Ask |
| Save reply drafts in Aide | Ask | Auto |
| Add memory | Ask | Ask |
| Create calendar events (stage 6) | Ask | Auto |
| Mark or archive email (stage 6) | Off | Auto |
| Send email (stage 6) | Off | Ask |
| Anything involving money movement | Not available | Not available |

- Every action, at every level, is written to `actions` with what triggered it, what it did and how to undo it. The interface shows this as an activity log.
- An action that originated from untrusted text is capped at Ask (§9.3).

## 12. Background service

- **Start at login** (optional, on by default after setup) with a tray icon showing status.
- **Jobs:** mail sync (IDLE plus poll), watched folder (file-system events), triage batches, analysis after each import, daily briefing, weekly memory review, database backup.
- **Catch-up:** jobs record their last run. When the computer wakes or the app starts, overdue jobs run once.
- **Daily briefing:** at a time the user picks, Aide builds a digest by code (alerts, important mail, due reminders, upcoming payments) and makes one model call to write it up. If nothing changed since the last briefing, no call is made.
- **Notifications:** native desktop notifications for urgent alerts and for mail from senders the user marked. Everything else waits for the briefing. Quiet hours are configurable. Phone push through ntfy or Telegram is stage 6.
- **Backups:** an encrypted copy of the database daily, keeping the last seven.

### 12.1 Installing and updating

Requested by the owner on 2026-12-11: an installed copy updates itself, so a new version never means reinstalling.

- **Windows first.** An NSIS installer that installs for the current user without admin rights, with Start menu and desktop shortcuts. Uninstalling removes the program and keeps the data folder: deleting it is the user's call. macOS and Linux packages follow the same approach later.
- **Updates come from the project's published GitHub releases.** The app checks at launch and every few hours, downloads a newer installer in the background, and checks it against the sha512 in the release's `latest.yml`. The interface shows that an update is ready; nothing installs until the user chooses "Update and restart", never on quit and never on its own. Before the installer runs, the shell stops the core cleanly (the watcher finishes the file in progress, the database closes), because the installer closes the app.
- **The update check is the only request Aide makes on its own, and it is always on** (the owner's decision of 2026-12-11): there is no setting to turn it off. It sends nothing about the user beyond what any download from GitHub does. A failed check (offline, no release, rate limit, bad download) is logged and tried again later; it never interrupts the user.
- **Releases.** A version tag that matches `package.json` runs a workflow that tests, builds and self-tests the packaged app on Windows and leaves a draft release. Installed copies see nothing until the owner publishes it.
- **No code signing**, the owner's decision of 2026-12-11. Windows SmartScreen warns on the first install (the README says how to go past it), and an update is checked against the release's checksum over HTTPS, not against a publisher.

## 13. Security and privacy

| Risk | Mitigation |
|---|---|
| Someone reads the disk | Encrypted database; secrets in the OS keychain |
| Another local program calls the API | Loopback only, random port, per-launch token |
| A malicious email instructs the model | §9.3: no tools in triage, approval for acting tools |
| A malicious statement file | Parsers are pure data readers, size-limited, run in the utility process |
| A malicious email as a file | Parsed as data within size, depth and part limits; shown as text only; no remote content is ever fetched; a link shows its real host and opens only on a click (§22) |
| A mail password or sign-in is read from the database | Sealed again inside the encrypted database with a key derived from the database key; never returned by the API (§22) |
| Data sent to the model provider | Minimal fields per task; account numbers and card numbers masked before sending; a local model is supported |
| A rogue connector plugin | Plugins are opt-in npm packages the user installs; they receive only the connector API, not database access |
| Supply chain | Lockfile, dependency review in CI, few dependencies in core |
| Lost data | Daily encrypted backups; export of everything to JSON and CSV |

No telemetry and no analytics. Aide makes two requests on its own: the update check of §12.1, which is always on, and the daily exchange-rate fetch of §7.8, made only when an account's currency differs from the display currency. Neither sends anything about the user. A mailbox the user adds is contacted continuously, and only to read (§8.2); an Outlook mailbox also contacts `login.microsoftonline.com` to sign in and to renew its sign-in.

## 14. Interface

### 14.1 Views

| View | Content |
|---|---|
| **Today** | Briefing, items needing attention, balance and forecast, coming up |
| **Inbox** | Important and filtered-out lists, reader with recap and actions, importance settings |
| **Money** | Accounts, forecast chart, alerts, monthly estimate, recurring, transactions, import |
| **Reminders** | Open and done, quick add |
| **Activity** | Approval queue and action log |
| **Memory** | Everything Aide knows, editable |
| **Settings** | Mailboxes, accounts and profiles, models and budget, autonomy, notifications, backup |
| **Ask Aide** | Chat panel available everywhere |
| **Setup** | First-run flow: passphrase or keychain, first mailbox, first statement import, model choice |

### 14.2 Design

- A design system is produced with Claude Design before any interface stage: colour tokens for dark and light, type scale, spacing, components, chart rules, motion.
- The prototype's look is the starting reference, not a constraint.
- Charts follow one set of rules: a single axis, colour by role, hover details on every chart, a table alternative, both themes checked.
- English and French from the start; all text goes through a translation layer.
- Keyboard reachable throughout; reduced-motion respected.

### 14.3 Standards for every interface change

These apply to each new screen, feature and revision, in every stage.

- **Tokens.** "Tokens only" is defined precisely in the design system's README, section "Tokens and literal sizes", and enforced by `packages/ui/src/styles/tokens.test.ts` (§21).
- **Current libraries.** Each stage starts by checking the interface stack (Electron, React, Vite and the interface libraries) against the latest stable releases and upgrading. Dependabot proposes updates weekly in between.
- **Design system first.** A new pattern is added to the design system with Claude Design, then built. Code uses tokens only: no literal colours, sizes or radii.
- **Accessible primitives.** Dialogs, menus, popovers, comboboxes and tooltips are built on a maintained headless component library chosen in stage 2, not written by hand.
- **Keyboard first.** Everything is reachable without a mouse. Ctrl/Cmd K opens a command palette that can navigate and act, not only chat.
- **Fast and forgiving.** Changes apply immediately and offer undo, in place of confirmation dialogs. Loading shows the shape of what is coming, not a spinner. An empty screen explains what will appear and how to get the first item in.
- **Native feel.** The window follows the OS: system theme and accent where available, platform window controls, native notifications and menus.
- **Motion with a purpose.** Transitions explain where something came from or went, last 300 ms at most, and disappear under reduced-motion settings.
- **Every width, theme and language.** Components adapt to their container. Each interface task is checked in dark and light, English and French, desktop and narrow widths.
- **Legible.** Text meets WCAG AA contrast in both themes; state is never shown by colour alone.
- **Review gate.** An interface task is done when screenshots of the running app have been compared with the design system and the differences fixed.

## 15. Connector plugins

```ts
interface BankConnector {
  id: string
  regions: string[]                       // ISO country codes
  setup(ctx: ConnectorContext): Promise<SetupStep[]>   // what to ask the user
  listAccounts(): Promise<ExternalAccount[]>
  fetch(accountId: string, since: string): Promise<{
    transactions: RawTransaction[]
    balance?: { amount: number; currency: string; at: string }
  }>
}
```

- A plugin returns raw transactions. Normalisation, deduplication and analysis are the same as for a file.
- Plugins get a small context: secret storage scoped to the plugin, an HTTP client, a logger. They do not get database access.
- Candidates for stage 6, terms to verify at that time: an EU provider (GoCardless Bank Account Data, Enable Banking), and SimpleFIN or Plaid for North America.
- Email and LLM providers use the same plugin mechanism.

## 16. Quality

- **Unit tests** (Vitest) for every parser, the deduplication logic and every analysis function. Parsers are tested against anonymised sample files kept in the repository, including French and Canadian formats.
- **Contract tests** for the API schemas.
- **Model-dependent code** is tested against recorded responses, so tests cost nothing and run offline. A small opt-in evaluation set checks triage quality on labelled sample emails when prompts change.
- **End-to-end tests** drive the built desktop app with Playwright.
- **CI** on GitHub Actions: typecheck, lint, tests, build for Windows, macOS and Linux.
- **Sample-data mode** stays in the app permanently: a new user or contributor can explore everything without connecting an account.

## 17. Stages

One stage per session. Each ends with the app runnable, tests green, and a short demo of what changed.

| Stage | Delivers | Done when |
|---|---|---|
| **0. Foundation** | Repository restructured into packages; licence; CI; Electron shell opening the existing prototype interface; core service skeleton with the encrypted database and API contract; design system from Claude Design | The app launches from the tray, the interface talks to the core, a migration runs, CI is green |
| **1. Money core** | Import pipeline (OFX, QFX, CAMT, QIF, CSV), bank profiles, watched folder, deduplication, balance anchors, merchants and categories, all analysis, alert lifecycle | Dropping real exports from a French and a Canadian bank produces correct transactions, recurring items and alerts, with no duplicates on re-import |
| **2. Money interface** | Money view on real data, import flow with profile confirmation, account management, Today's money parts; the Windows installer with in-app updates (§12.1) | A first-time user can go from an empty app to a forecast using only a statement file; the app is installed on Windows from its installer and moves from one release to the next through its own update, without reinstalling |
| **3. Email** | IMAP connector with both sign-in modes, sync, triage stages 0 and 1, Inbox on real mail, sender overrides | Outlook and Gmail mailboxes sync and stay in sync; filtering works with no model configured |
| **4. Model layer** | Provider interface with Anthropic and OpenAI-compatible providers, budget and meter, triage stage 2, merchant categorisation, chat agent with tools, memory with its page, bank alert email parser | Recaps and importance come from the model within budget; chat answers from tools; memory proposals appear and can be edited |
| **5. Secretary** | Scheduler with catch-up, daily briefing, notifications, approval queue, autonomy settings, activity log, reply drafts, setup flow, backups | Aide runs unattended for a week, briefs daily, and every action it took is visible and reversible |
| **6. Extensions** | Bank connector plugins, calendar, PDF statements, phone notifications, markets, sending mail | Each is its own sub-stage, ordered by what you want most at that point |

What happens to the prototype: its interface code moves to `packages/ui` as the starting point, its analysis moves to `packages/core` with tests, and its sample data becomes the sample-data mode. Its small agent server is replaced by the core.

### How each stage is run

1. The orchestrator session writes a stage plan from this spec: tasks, files, acceptance checks.
2. Interface tasks start with a Claude Design pass that produces the screens to build.
3. Opus sub-sessions each take one task, with the spec section, the plan and the relevant files as their brief.
4. The orchestrator reviews each result against the acceptance checks, runs the tests and the app, and integrates.
5. The stage ends with this spec amended to match what was actually built.

## 18. Decisions on open points

Accepted by the user on 2026-12-10.

| Point | Decision |
|---|---|
| Licence | AGPL-3.0 |
| Name | Aide |
| Microsoft application id | The project registers one and ships it; users can override it with their own |
| Default models | Claude Haiku 5.5 for triage, Claude Opus 5.5 for reasoning; any provider selectable |
| Currencies | Per-account figures, plus a combined total in a display currency using a public daily rate |
| Languages | English and French from stage 0 |
| Stage order | Money before email, as in §17 |
| Repository | Public on GitHub from stage 0 |
| Code signing | None: the Windows installer and its updates are unsigned (decided 2026-12-11) |
| Update check | Always on, no setting to turn it off (decided 2026-12-11) |

## 19. Stage 0 as built

Completed 2026-12-10. What exists, and where it differs from the sections above.

**Built**

- Workspace packages `shared`, `core`, `ui`, `shell` (§5.1).
- Core: encrypted SQLite, numbered migrations, key from a raw key or an Argon2id passphrase, HTTP and WebSocket API (`/v1/status`, `/v1/settings`, `/v1/events`) with a bearer token, Host-header check, and optional serving of the built interface.
- Shell: single instance, core run as a utility process with one automatic restart, sandboxed window with a strict content security policy, tray, start at login, and an unlock window for the passphrase path.
- Interface: the prototype views on sample data, English and French throughout, settings (language, theme, display currency, safety buffer) stored in the core and synced live.
- Design system in `design/system/`, published with Claude Design.
- CI: lint, typecheck, build and tests on Linux, Windows and macOS, plus a desktop end-to-end test on Linux.

**Differences from the plan**

- The SQLite library (`better-sqlite3-multiple-ciphers` 13) is a Node-API module with bundled prebuilt binaries, so there is no native rebuild step. Tests and standalone runs of the core still use Electron's Node, to match the app.
- Dependency install scripts are disabled for the whole repository (`.npmrc`). No dependency needs one, and without this npm compiled the SQLite module from source on Windows.
- The core's port is random on first launch and then remembered in the data directory. The interface's origin includes the port, and browser storage is per origin; a new port on every launch would have emptied it.
- The passphrase unlock window was planned with the setup flow in stage 5. It was needed now for machines with no OS keychain.
- The prototype's remaining state (reminders, dismissed alerts, handled emails, importance rules) is still in browser storage. It moves to the core with the stages that own it.

**Not verified**

- The OS keychain path, a real tray, and start at login on Windows, macOS and a Linux desktop. Development happened on a machine with neither a keychain nor a tray; those paths are written and covered where a stand-in was possible.
- Packaged builds. Packaging must unpack the SQLite prebuilt binaries from the archive.

**Carried forward**

- Opening the interface from the core's address in a plain browser has no way to receive the token, so it runs as a preview. A token hand-off is needed before the home-device mode.
- Adding a language means extending `LocaleSchema` in `shared` as well as adding a strings file.
- Phone-width gaps for the interface pass in stage 2: preferences are unreachable, the add-reminder field is squeezed, and chart labels can collide.
- The interface still uses the prototype's styles. Adopting the design system's tokens (including the display typeface and the removal of gradients) is part of stage 2.

## 20. Stage 1 as built

Completed 2026-12-11. The stage plan, with each task's acceptance checks, is in `docs/plans/stage-1-money-core.md`. Stage 1 is core only: the interface still runs on sample data until stage 2.

**Built**

- Parsers for OFX 1.x and 2.x, QFX, QIF, CAMT.053 and CSV. They take bytes and return data, never throw, and refuse a file over 16 MiB. XML is read by a small reader written for the purpose, which refuses any document type or entity declaration.
- Bank profiles (§7.3) as plain JSON in `profiles/`, seven shipped: four French, three Canadian. Inference proposes a profile for an unknown CSV with a confidence per field. Only an exact header match imports without confirmation.
- Merchants and categories (§7.6 steps 1 to 3): normalisation of French and Canadian bank wording, a built-in table of about 335 rules, user corrections that always win, merge and undo.
- Import with deduplication, balance anchors and gap detection (§7.4, §7.5).
- All the analysis of §7.7, as pure functions, with a biweekly cadence added. Alerts have a lifecycle (open, dismissed, resolved) and resolve themselves.
- The API for all of it, events on the WebSocket, and the watched folder (§7.1 item 1), on by default at `~/Aide/Import`.
- An acceptance test per country: invented multi-month exports in real layouts, dropped into the watched folder of a running core.

**Differences from the plan**

- **A bank id is not always an identity (§7.4).** Banque Populaire reuses ids for different transactions and gives the export day's rows temporary ids; Caisse d'Épargne gives every row the same id. Matching therefore runs in four passes: bank id when it is unique and consistent; exact content with an occurrence index; same day and amount with different wording, across formats or for export-day rows; and up to three days apart under the same conditions. A row whose id is known but whose date, amount and wording all differ is imported with a warning, not reported as a conflict.
- **The fingerprint uses the folded raw description**, not the merchant key, so improving the merchant normaliser never duplicates old rows.
- **Accounts across formats.** A CSV carries no account number. When a numbered statement arrives and an un-numbered account of that currency exists, the statement joins it if at least five rows, and 80 % of the overlapping rows, agree. Otherwise the user is asked once.
- **OFX available balance is ignored.** It includes holds and credit limits and does not reconcile with transactions. A CAMT opening balance is stored as the previous day's closing balance.
- **Alert identity.** A missed payment is identified by the series' last payment; low balance and stale data are one alert per account for as long as the episode lasts. This keeps a dismissal attached to the problem the user saw. A dismissed alert reopens only if it becomes more severe.
- **Missed payments are judged at the account's last data date**, not today. An account with no fresh data raises a stale alert, not a list of missed payments.
- **No forecast without a known balance, and none for a credit card.** The response says why, so the interface can ask for a balance.
- **The safety buffer applies only to accounts in the display currency.** Others are warned below zero. Currency conversion (§7.8) moves to stage 2 with the view that shows it, because the rate fetch adds a network destination.
- **Files that need an answer wait.** A file whose account, currency, date order or profile only the user can give stays in the folder and is listed by the API. Nothing is written for it.
- **The watcher only touches statements.** Other files in the import folder are never moved and never read beyond the first 64 KiB.
- **Twice-monthly pay** is stored as two monthly series; there is no cadence for it.

**Not verified**

- Exports downloaded by the user from their own French and Canadian banks. Real data cannot be committed, so the acceptance tests use invented data in real layouts. During the stage, about 75 public sample files (anonymised exports from French and Canadian banks among them) were run through the parsers, the importer and the analysis outside the repository; four overlapping Banque Populaire exports import to the same 179 transactions in any order.
- Six of the seven shipped profiles. Only the Banque Populaire / Caisse d'Épargne profile was checked against real exports. No real export was found for Desjardins, TD, Tangerine or Scotiabank.
- The watched folder on Windows and macOS, beyond what CI runs. The cross-device move and the retry on a busy file are tested with injected failures only.
- The model-assisted steps (CSV mapping fallback, categorising unknown merchants): stage 4. The built-in rules categorised about 45 % of the transactions in the French and Canadian samples.

**Carried forward**

- A payment from a chequing account to the user's own credit card is not recognised as a transfer. It is left out of the forecast and the monthly estimate.
- The duplicate and unfamiliar-payment floors (10 and 100 major units) are the same in every currency.
- A bank that regenerates ids for booked rows will produce duplicates. Two identical same-day payments split across two exports can merge in a narrow case.
- QIF dates in Quicken's years-since-1900 form, and QIF files that begin with comment lines, are refused.
- A CSV preamble balance ("Solde au …") is not read as an anchor; only a balance column is.
- Truncated merchant names from fixed-width bank labels; direct debits whose memo is free text keep that text in the merchant name.
- Changing the merchant normaliser after a release needs the old keys kept as aliases.
- Packaging must copy `profiles/` into the app's resources and pass its path to the core.
- A per-transaction category cannot be withdrawn once set. There is no undo for deleting an account; the API asks for an explicit confirmation flag instead.
- For stage 2: the import flow (profile confirmation, the questions a waiting file asks), a setting for the import folder, renaming of imported accounts and merchants, and a typed-in balance prompt for accounts without one.
- For stage 2, packaging and updates (§12.1):
  - The packaged app carries the native modules (SQLite, Argon2) unpacked from the archive for Windows x64, and `profiles/` in its resources, whose path the shell passes to the core.
  - CI self-tests the packaged app on Windows: open an encrypted database, run the migrations, load the profiles, import a fixture, report the result.
  - The "update ready" indicator goes through the design system first, like any interface change (§14.3).
  - At the end of the stage the orchestrator installs the built installer on the Windows machine itself and checks: install without admin rights, first launch, tray, the OS keychain, start at login and the watched folder (the stage 0 items not yet verified), then an update from one test version to the next, then an uninstall that keeps the data folder.
  - Test builds made for the update check have their own app id, executable name, product name and data folder, so they can never replace or read a real install.

## 21. Stage 2 as built

Completed 2026-12-11. The stage plan, with each task's acceptance checks and the orchestrator's review notes, is in `docs/plans/stage-2-money-interface.md`; the approved screens are in `design/screens/stage-2/`.

**Built**

- The interface on the design system's tokens (`packages/ui/src/styles/tokens.css`, checked against `tokens.json` by a test that also refuses literal colours and repeated sizes), Space Grotesk bundled, gradients removed. Accessible primitives on **React Aria Components** (the headless library §14.3 asked for), data through **TanStack Query** refreshed by the core's WebSocket events, one place for core errors, and a command palette on Ctrl/Cmd K.
- Money on real data: summary, combined total, alerts with undo, a 30-day forecast per account with a table alternative, accounts, the monthly estimate across accounts, recurring payments, transactions with filters and paging, category and merchant changes with undo. Sample data goes through the same views, turned into the API's shapes by an adapter.
- Import by drop, file picker or watched folder: the column check for an unknown CSV, the questions a file can ask (which account, currency, date order), the result with skipped rows, and files waiting in the import folder. Every stage 1 fixture goes through it.
- First launch shows an empty state with sample data as a choice; Accounts (rename with undo, typed-in balance, removal with confirmation), Today's money parts, and a Settings view (import folder, Downloads, display currency, safety buffer, language, theme), which also closes the §19 phone-width gaps.
- Core: the European Central Bank's daily rates (§7.8) and a combined total and estimate in the display currency; the fields the screens need; default account names flagged so the interface labels them by type and number ending; a code for each refusal of an import folder.
- The Windows installer (§12.1): NSIS, per user without admin rights, data kept on uninstall, a packaged self-test run in CI on Windows, and a release workflow that turns a version tag into a draft release. In-app updates from the GitHub releases, verified against `latest.yml`, installed only on "Update and restart" after the core has stopped. Update-test builds with an identity of their own, checked against the real build by a script, and a CI workflow that makes them.
- The design system gained size, motion and avatar tokens, a scrim colour, half spacing steps, a `large` text style and fourteen component entries for the new patterns.

**Differences from the plan**

- **A second automatic request.** The exchange-rate fetch goes to the ECB, at most once per local day (an hour after a failure), only when an account's currency differs from the display currency, never inside a request. §2, §7.8 and §13 are amended. It can be switched off for test runs (`AIDE_RATES=off`); core tests refuse any request off the loopback address.
- **Arithmetic for conversion** is in `shared` with BigInt: one division, rounded half away from zero; no floating point touches an amount. The safety buffer is still checked only for accounts in the display currency.
- **"Tokens only" is narrower than §14.3's wording.** Colours, radii, shadows, motion, type sizes, spacing and recurring component sizes are tokens; hairlines, breakpoints (CSS cannot use custom properties in media queries) and one-off layout dimensions may stay literal. The rule is in the design system README.
- **The "update ready" indicator, the command palette and the other new patterns** were drawn on the stage's screens first and added to the design system after they were built, in task 9. The published Claude artifact of the design system was updated to match on 2026-12-12.
- **Updates run only in the packaged Windows app.** The check is at launch and every four hours, with a backoff from 30 minutes to four hours after failures, and stops once an update is ready. The interface only ever sees "none", "ready" or "installing". Nothing is relaxed for unsigned builds: the sha512 is always checked, and the publisher check applies only to signed builds, which write a publisher into `app-update.yml`.
- **The default import folder is `~/<app name>/Import`**, set by the shell, so an update-test build never watches the real folder. It is part of a build's identity, with the data folder, the updater cache and the feed.
- **Argon2 is loaded only for a passphrase.** Its Windows binary needs the Visual C++ runtime, which a clean machine may lack; the keychain path starts without it.
- **The packaged build** is configured in `packages/shell` (the app package), passes the installed Electron version to electron-builder, and overrides `tar` to version 8 because electron-builder 26 depends on a `tar` 7 with high-severity advisories.
- **Hono stays on version 4**: `@hono/node-ws` does not yet accept Hono 5, which also needs Node 22.12.

**Verified on Windows** (2026-12-11, Windows 11, results in `docs/reference/windows-install-check.md`), with the update-test builds: install without admin rights, shortcuts and a per-user uninstall entry, first launch on the keychain path with an encrypted database, the window and tray behaviour, the watched folder, and an update from 0.1.1 to 0.1.2 found, downloaded, verified and installed on "Update and restart" with the data kept. On 2026-12-12 the owner checked by hand the tray menu and Quit, start at login, and an uninstall that keeps the data and import folders.

**Added after the stage** (2026-12-20, from the list carried forward; in the release after 0.1.0)

- **The column check follows the user's corrections.** `POST /v1/imports/preview` (the file's bytes again, the edited profile in the options header) and `POST /v1/watch/waiting/:id/preview` read a CSV with a profile and answer with the rows, the count and the totals, or with the reason the file cannot be read that way. They write nothing: no run, no profile, no transaction, no event. The dialog asks once the choices stop changing and falls back to "counted at import" when the request fails.
- **A bank name** can be typed in the column check; it names the saved profile and, through it, the new account's default label.
- **Profiles that already read the file** (a `needs-profile` result's suggestions) are offered above the columns by name; choosing one imports with it.
- **The uninstaller removes the updater's cache** (`%LOCALAPPDATA%\aide-updater`) on a real uninstall and keeps it during an update.
- **The app user model id** is set at start in the packaged Windows app, from the packed `package.json`, where the build writes the same id as the installer's shortcuts (needed for notifications, stage 5).
- **Amounts are written with the minus sign** (U+2212) the screens draw.
- Dependabot is told not to propose Hono 5 or a newer major of `@types/node`.

None of these has been checked on Windows: the uninstall cleanup and the app user model id are exercised only by building the installer in CI.

**Verified with the real releases** (2026-12-20, results in `docs/reference/windows-install-check.md`): the tags `v0.1.0` and `v0.1.1` each ran the release workflow and were published. Aide 0.1.0, installed from the release page through the installer's own pages without admin rights, found 0.1.1 on GitHub at its next launch, downloaded only the changed blocks (1.8 MB of 121 MB), verified it, installed it and reopened at 0.1.1 with its data. The install began when the owner clicked "Update and restart", nineteen seconds after the download.

**Not verified**

- In the update: "What's new", the feed stopped afterwards and an import during the update.
- SmartScreen as a new user sees it, quitting from the tray before installing, and the uninstall of 0.1.1 with its cleanup of the updater's cache.
- The Electron end-to-end tests on the development machine (no virtual display); they run in CI on Linux.
- macOS and Linux packages (later, §12.1).

**Carried forward**

- The interface bundle is about 1.08 MB (322 kB gzipped); it loads from disk.
- Programs started from a Claude desktop session on Windows run inside its MSIX container, with their AppData writes redirected; start an app under test from the Start menu.

## 22. Stage 3 as built

Built 2026-12-21, against a scripted mail server and a scripted Microsoft token endpoint on the loopback address. The check on real Outlook and Gmail mailboxes (task 11 of the plan) is still to run, and the project's Microsoft application id is not registered yet, so no Outlook mailbox can be added until it is. The stage plan, with the owner's seven decisions, each task's acceptance checks and the orchestrator's review notes, is in `docs/plans/stage-3-email.md`; the approved screens are in `design/screens/stage-3/`.

**Built**

- The IMAP connector (`packages/core/src/mail/connector/`, on `imapflow`): implicit TLS or mandatory STARTTLS, TLS 1.2 at least, certificates always verified with no setting to turn that off. It only reads: the inbox is opened with `EXAMINE`, parts are fetched with `BODY.PEEK` and a size limit, a whole message is never fetched, and a test holds the commands to an allow-list. Presets for Gmail, Outlook, Fastmail and iCloud, and a manual server form.
- Two sign-in modes (§8.1): a password or app password, and for Outlook OAuth 2 with PKCE through the system browser and a listener on the loopback address that lives for one sign-in. Only `IMAP.AccessAsUser.All` and `offline_access` are asked for, so the user types the address. The shell opens the browser only for a sign-in the core names, and only on Microsoft's exact authorize address.
- Secrets (§5.3, decision 4): a `secrets` table in the encrypted database, each value sealed with AES-256-GCM under a key derived from the database key (HKDF-SHA-256, a label per purpose) and bound to its mailbox. No API route returns one; only the code that adds a mailbox and the connector can read them.
- Message parsing (`mail/parse/`, on `postal-mime` for the MIME structure): limits on size, lines, headers, nesting and parts; HTML reduced to text by a tokenizer written for the purpose, which drops scripts, styles and hidden elements and never resolves anything; links kept only for http and https, with their real host and a flag when the label names another site.
- Sync (§8.2): the last 30 days newest first, then IDLE with a full check every 15 minutes; exact resume from the UID validity and last UID; mail matched again after a UID validity change; messages removed from the inbox marked gone. A refused password or an expired sign-in is never retried by itself. One mailbox failing does not stop another.
- Triage stages 0 and 1 (§8.3) as pure functions: bulk and automatic mail recognised from headers, sender rules by address or domain (always show, never show, bank), three category switches, and the user's correction of one message. Each result carries its stage and a reason code the interface puts into words. Mail nothing decides is shown as "not sorted" (decision 3). No model is called.
- Statement attachments (§7.1 item 3, decision 5): imported like a watched file when the sender is marked as a bank, offered otherwise; never twice, from an email or a folder. Only such an attachment is ever downloaded. An import can now be undone (`import_runs.undone_at`), from the email or from Money.
- The API (mailboxes, sign-ins, emails with keyset paging, contacts, importance, statements, the mail overview) and four events. Adding a mailbox tests the connection first and saves nothing on failure.
- The interface: Mailboxes in Settings with the add dialog for both sign-in modes, the Inbox on real mail (Important, Not sorted, Filtered out with the reason, a text-only reader, sender rules, handled with undo), statement states, Today's mail parts, recent imports in Money. Sample mail shows only until the first mailbox exists. The prototype's mail state left browser storage (§19).
- Migrations 005 (mail tables), 006 (import undo) and 007 (inline images).

**Decided on the way**

- Gmail uses an app password; Google's OAuth for full mail access needs a paid yearly assessment (decision 2).
- Mail text is kept until the mailbox is removed, capped at 256 KiB a message (decision 6). Attachments are kept as names.
- A domain rule covers its subdomains.
- With only headers to go on, a newsletter and marketing mail cannot be told apart: both read "Newsletter" unless the mail is marked bulk with no list.
- The Microsoft registration must allow work and personal accounts, because the sign-in goes through `/common`.
- Today lists mail only from senders the user always shows or marked as a bank; unsorted mail is a count.

**Not verified, or left open**

- Nothing has run against a real provider: server names, the wording of refusals, IDLE behaviour, throttling, Microsoft's sign-in. Task 11 checks them.
- Windows and macOS have not run this stage's code; CI does on the pull request.
- A bank sender is recognised by its From address alone. The mail server's SPF and DKIM verdict is not read, so a forged address could get a statement imported; the import can be undone.
- `feedback` rows, which keep a sender's address and the previous result, outlive their mailbox.
- The parser reads `postal-mime`'s internal tree, since its public interface gives neither part numbers nor the raw parts; a test fails if an update moves it.
- No screen reader was run. The repository still has no export or backup, so "secrets are absent from an export" has nothing to test until stage 5.

