# Stage 3 plan: email

Written by the orchestrator session on 2026-12-21 from [the design spec](../specs/2026-12-10-aide-design.md), §17 "How each stage is run". Each task below is done by one Opus sub-session, then reviewed by the orchestrator against its acceptance checks before the next one starts. The owner accepted the seven points under "Decisions for the owner" as recommended on 2026-12-21.

## Goal

Spec §17, stage 3: the IMAP connector with both sign-in modes, sync, triage stages 0 and 1, Inbox on real mail, sender overrides.

Done when: an Outlook and a Gmail mailbox sync and stay in sync; filtering works with no model configured.

## Scope

In: §6 tables `mailboxes`, `emails`, `contacts` and `feedback`; §8.1; §8.2; §8.3 stages 0 and 1; §7.1 item 3 (statement attachments from a bank sender go to the importer); the storage of mail secrets (§5.3); §14.1 Inbox, the Mailboxes part of Settings, and the mail parts of Today; the prototype state that belongs to mail (handled emails, importance rules, §19), moved from browser storage to the core.

Out, with the stage that owns it:

| Left out | Owner |
|---|---|
| Any model call: triage stage 2 (category, importance with a reason, recap, extracted dates and amounts, suggested actions), stage 3, the chat agent | Stage 4 |
| Bank alert emails turned into provisional transactions and balance anchors (§7.1 item 4) | Stage 4 |
| Links between an email and a money alert (§8.4): they need the amounts stage 2 extracts | Stage 4 |
| Preferences in plain language and learned rules (§10.4). Stage 3 records `feedback`; nothing reads it yet | Stage 4 |
| Reminders on real data, reply drafts, notifications for marked senders, the scheduler with catch-up, the setup flow | Stage 5 |
| Marking, moving, archiving or sending mail. Stage 3 only reads | Stage 6 |
| Folders other than the inbox | Not scheduled |

## Decisions for the owner

All seven were accepted as recommended on 2026-12-21. The plan below follows them.

1. **Microsoft application id** (§8.1, §18). The project has to register one before task 5 can be checked against a real Outlook account, and only the owner can do it: a free app registration in Microsoft Entra, account types "Any organizational directory and personal Microsoft accounts" (task 5 signs in through `/common`, which a personal-only registration is refused at), platform "Mobile and desktop applications", public client flows allowed, no client secret, the redirect `http://localhost` (no port, no trailing slash), delegated permissions `IMAP.AccessAsUser.All` and `offline_access`. The id is not a secret and ships in the code; a user can override it in Settings. Recommended: register it while tasks 2 to 4 run.
2. **Gmail signs in with an app password**, as §8.1 says. Google's OAuth for the full-mail scope needs a yearly paid security assessment for a published app, which does not fit a self-hosted project. Settings explains how to create the app password (2-step verification must be on).
3. **Mail with no decision.** With no model, stages 0 and 1 decide only part of the mail: bulk mail is filtered out, an overridden sender is shown or hidden. Recommended: everything else lands in the main list as "not sorted", shown without a recap, so nothing a person wrote is hidden by default. Stage 4 sorts that group with the model. Categories stay empty until then, except the ones headers can prove (newsletters, promotions, automated updates).
4. **Where mail secrets live** (§5.3: "stored the same way" as the database key). Recommended: a `secrets` table in the encrypted database, each value sealed again with a key derived from the database key (HKDF, a label per purpose), never returned by any API route and never included in an export. It works the same in the desktop app and in standalone mode, and a secret never sits in a config file. The alternative, one keychain entry per secret through the shell, does not exist in standalone mode.
5. **Known bank senders** (§7.1 item 3). Recommended: a sender is a bank sender when the user marks it so (a contact role). A statement file from such a sender is imported like a file in the watched folder; from any other sender it is only offered ("Import this statement?"). No shipped list of bank addresses in this stage.
6. **Retention.** Recommended: headers and text are kept until the mailbox is removed, with the text capped at 256 KiB per message; removing a mailbox deletes its mail, its cursor and its secrets after a confirmation. A retention setting can come with backups in stage 5.
7. **Real mailboxes for the final check** (task 11). The owner adds their own Outlook and Gmail accounts in the installed app and types the credentials themself; the orchestrator never enters a password or a sign-in. Recommended: use real accounts, since read-only access changes nothing in them, or throwaway ones if preferred.

## Rules for every task

The fifteen rules of the [stage 1 plan](stage-1-money-core.md#rules-for-every-task) and the stage 2 additions (interface rules, review gate, [stage 2 plan](stage-2-money-interface.md#rules-for-every-task)) apply, with these changes:

- Rule 5 becomes: **the only new network connections are to the user's own mail server and, for the Outlook sign-in, Microsoft's sign-in endpoints**, each in its own module, each logged without content. Still no model call and no telemetry. Tests never leave the loopback address: the core's test guard that refuses non-loopback requests is extended to sockets.
- **Aide only reads.** A mailbox is opened read-only (`EXAMINE`), bodies are fetched with `BODY.PEEK`, and no code path sets a flag, moves, deletes, appends or sends. A test asserts the commands the connector may issue.
- **Email is untrusted input** (§2, §9.3). A message is parsed as data: size limits on the message, each part and the header block; a cap on MIME nesting; no remote content fetched, ever; HTML is reduced to text by a converter that executes nothing and resolves nothing; the interface renders mail as text, never as HTML. A link is shown with its real host and opens in the system browser only on a click. Parsers never throw on malformed input.
- **TLS always.** Implicit TLS or STARTTLS with certificate verification; a server offering neither is refused with a clear message. No setting disables verification.
- **Secrets** never appear in logs, errors, API responses, events, exports or test snapshots. A test greps the log of a full sync for the test password and token.
- **Fixtures are invented**: no real address, name, message or header from anyone's mailbox. `samples-external/` (never committed) may hold real messages for checking parsers by hand.
- **Never run tests or delete anything on the owner's Windows machine.** Windows coverage comes from GitHub's runners. Only the orchestrator touches the Windows host, in task 11, with the owner's go-ahead.

## Shared decisions

- **Layout.** Mail code lives in `packages/core/src/mail/`: `connector/` (IMAP, sign-in), `parse/` (MIME, HTML to text), `sync/`, `triage/`, `stores/`, and a `MailService` beside `MoneyService`. Tests mirror it under `packages/core/test/mail/`. Contract in `packages/shared/src/mail.ts` and `mail-api.ts`.
- **Libraries.** `imapflow` for IMAP (§8.1) and `postal-mime` for parsing a message; both are maintained and have no install script. HTML to text is written in the stage (a tokenizer, no DOM, no dependency) unless task 0 finds a maintained library that executes nothing and has no install script. Task 0 confirms each choice against the current releases.
- **Testing IMAP.** A small scripted IMAP server in the test code, on the loopback address, speaks enough of the protocol for the connector's commands (login, XOAUTH2, capabilities, EXAMINE, UID SEARCH and FETCH, IDLE, a changed UID validity, dropped connections). No test talks to a real provider.
- **Triage is pure.** Stages 0 and 1 are functions of a message's headers, the contact overrides and the settings, with no clock and no I/O. Changing a rule re-runs them over stored mail, which costs nothing; the result is stored on the email row with the stage and the reason that decided it.
- **Data mode.** Money's `dataMode` stays as it is. Mail gets its own: sample mail until the first mailbox exists, with the visible "Sample data" label, as now.
- **Events.** The WebSocket gains `mail.synced`, `mail.changed`, `mailbox.status` and `contacts.changed`; the interface's query cache follows them as it does for money.

## Tasks

Run in this order. Each depends on the ones before it.

### 0. Current libraries

Files: `package.json` files, `package-lock.json`, whatever the upgrades break.

- Bring the interface stack and the tooling to their latest stable releases (§14.3), starting from Dependabot's open pull request (nine minor updates, one CI job failing: find out why).
- Add `imapflow` and `postal-mime` to the core, check their licences, install scripts and transitive dependencies, and that the packaged app still builds and passes its self-test. Report on an HTML-to-text library or the case for writing one.

Acceptance: lint, typecheck, tests, build, the end-to-end test and the packaged self-test pass; the app runs as before.

### 1. Design pass (orchestrator with the owner)

Not a sub-session. The orchestrator drafts the screens as a design artifact in Claude from the design system in `design/system/`, the owner approves them before any interface code, and they are exported to `design/screens/stage-3/`:

- Inbox on real mail: the main list (important, then not sorted), the filtered-out list with the reason each message was filtered, the reader (sender, date, text, links with their host, attachments by name), "handled" with undo.
- Sender overrides: always show, never show, mark as a bank, from the reader and from a list in the importance settings; the category switches.
- Mailboxes in Settings: the list with each mailbox's state (syncing, up to date, sign-in needed, cannot connect), add a mailbox (provider choice, the Outlook sign-in in the browser, the app-password form with its help), remove with confirmation.
- A statement attachment: imported from a bank sender, offered from another.
- Today's mail parts on real data; the Inbox badge.
- Empty states (no mailbox yet, with sample mail as a choice; nothing important), loading shapes, the backfill in progress.
- Narrow widths, both themes, French.

New patterns go into the design system during task 10, from what was built.

### 2. Contract, schema and secrets

Files: `packages/shared/src/`, `packages/core/src/db/migrations/`, `packages/core/src/mail/stores/`, the key handling in `packages/core/src/keys.ts`.

- Zod schemas for a mailbox (without secrets), an email (headers, text, attachments by name, type and size, triage result, status), a contact with its overrides and role, the importance settings, sync status, and the events.
- Migration 005: `mailboxes` (settings, sign-in mode, UID validity and last UID), `emails`, `contacts`, `feedback`, `secrets`; STRICT tables, the indexes the lists need.
- Stores, and the secrets store of decision 4 with its tests: a value cannot be read back through any route, is absent from an export, and is unreadable with another database key.

Acceptance: contract tests for every schema; migration tests from a stage 2 database; the secrets tests.

### 3. Message parsing

Files: `packages/core/src/mail/parse/`.

- A raw message becomes headers (decoded, addresses parsed), the plain text (the text part, or the HTML part reduced to text), and the attachment list, within the limits in the rules.
- Fixtures: invented messages covering multipart alternatives, nested messages, encoded headers in French, quoted-printable and base64, a newsletter with `List-Unsubscribe`, malformed and oversized input, HTML with scripts, remote images and tracking links.

Acceptance: unit tests on every fixture; a property test that no input throws; nothing in the output of the HTML fixtures is a tag, a script or a fetched resource.

### 4. IMAP connector, password sign-in

Files: `packages/core/src/mail/connector/`, the test IMAP server.

- Connect with TLS and an app password, read the capabilities, open the inbox read-only, list UIDs since a date or a UID, fetch messages with `BODY.PEEK`, wait in IDLE.
- Provider presets (server, port, security) for Gmail, Outlook, Fastmail and iCloud, and a manual form for the rest.
- Errors as codes the interface can put into words: wrong password, app password required, IMAP switched off for the account, certificate refused, server unreachable.

Acceptance: tests against the scripted server for each command and each error; the test that only reading commands are ever issued; the log test for secrets.

### 5. Outlook sign-in with OAuth 2

Files: `packages/core/src/mail/connector/oauth/`, `packages/shell/src/` (opening the browser), the shell and interface bridge.

- Authorization code with PKCE and a `state` value, through the system browser, back to a listener on the loopback address that lives only for the sign-in and accepts only the expected path and state.
- The refresh token goes to the secrets store; access tokens are kept in memory, refreshed before they expire, and used with XOAUTH2. A revoked or expired refresh token puts the mailbox in "sign-in needed" without losing its mail.
- The shell opens only Microsoft's authorize URL for this purpose. The shipped application id (decision 1) can be overridden in Settings.

Acceptance: tests of the flow against a scripted token endpoint on the loopback address (success, cancelled, wrong state, refresh, revoked); XOAUTH2 against the scripted IMAP server. A real Outlook account is task 11.

### 6. Sync

Files: `packages/core/src/mail/sync/`, the core's start and stop.

- First run backfills the last 30 days of the inbox (a setting), oldest last, so the newest mail shows first; progress is reported.
- Then IDLE, with a poll every 15 minutes as the fallback, and reconnection with a backoff. The cursor is the UID validity and the last UID; a restart resumes exactly; a changed UID validity re-reads the window without duplicating mail (matched by `Message-ID` and date).
- Messages deleted or moved out of the inbox on the server are marked gone, not shown, and not deleted from the database until the mailbox is removed.
- Each mailbox syncs on its own; one failing does not stop another. The core stops sync cleanly before an update, as it does the watcher.

Acceptance: tests against the scripted server: backfill, resume after a restart at every point, new mail through IDLE and through the poll, a dropped connection, a changed UID validity, an expunged message, two mailboxes with one failing.

### 7. Triage stages 0 and 1, and statement attachments

Files: `packages/core/src/mail/triage/`, the link to `MoneyService`.

- Stage 0: bulk markers (`List-Unsubscribe`, `List-Id`, `Precedence`, `Auto-Submitted`), no-reply patterns, with the header-provable categories.
- Stage 1: sender overrides (always show, never show) by address and by domain, the category switches, the bank role. An override always beats stage 0.
- Each result records the stage and the reason. A correction by the user ("this was not important", "always show this sender") writes a `feedback` row and, when it is an override, the contact.
- A statement attachment (by the importer's own format detection, within its size limit) from a bank sender is handed to the importer as a watched file would be, and shows in the import history with the email as its source; from another sender it is offered. Only such an attachment is ever fetched; nothing else is stored.

Acceptance: table-driven tests of both stages; re-triage after a rule change; an attachment from a bank sender imported once and not again on a re-sync; a hostile attachment refused by the importer's limits.

### 8. API

Files: `packages/core/src/server/routes/`, `packages/core/src/mail/service.ts`.

- Mailboxes: list, add (test the connection first, then save), start and finish the Outlook sign-in, update, remove; sync status and "sync now".
- Emails: the two lists with paging, one message, mark handled and undo, correct a triage result.
- Contacts and overrides; the importance settings.
- No route returns a secret, and none takes a path or a URL to fetch.

Acceptance: contract tests for each route, including auth, paging, a removed mailbox's mail being gone, and the events sent.

### 9. Mailboxes in Settings

Files: `packages/ui/src/views/Settings.tsx` and new components, `packages/ui/src/lib/`.

- The mailbox list with live status, the add flow for both sign-in modes with the errors of task 4 put into words, remove with confirmation.
- The typed client and the query hooks for all of task 8.

Acceptance: component and client tests on recorded responses; an end-to-end step adds a mailbox on the scripted server and sees it sync; the review gate.

### 10. Inbox, Today and the stage review

Files: `packages/ui/src/views/Inbox.tsx`, `Today.tsx`, new components; then whatever the review finds.

- Inbox as designed in task 1, on real mail, with sample mail when no mailbox exists; overrides and the category switches; handled with undo; the attachment states; the reason a message was filtered, and "show it anyway".
- Today's mail parts and the Inbox badge on real data; palette actions (go to a mailbox's mail, add a mailbox, sync now).
- The prototype's mail state leaves browser storage.
- Then the orchestrator's review: everything run, the screenshot pass across themes, languages and widths, the design system caught up with the new patterns, and fix-up tasks.

Acceptance: the stage's "done when" as an end-to-end test on the scripted server: add a mailbox, mail arrives, a newsletter is filtered, an override moves a sender, new mail appears without a restart; the review gate.

### 11. Real mailboxes and release (orchestrator, with the owner's go-ahead)

- A release from a version tag, published, and the installed Aide updated to it through its own updater.
- The owner adds an Outlook account (OAuth) and a Gmail account (app password) in the installed app, typing the credentials themself. Checked: the backfill, new mail arriving through IDLE, a restart resuming without duplicates, a day of staying in sync, nothing marked read or moved in either mailbox, bulk mail filtered with no model configured, an override applied.
- Results go in `docs/reference/mail-check.md`. The hand checks still open from stage 2 (tray quit with an update ready, "What's new", start at login, the uninstall of the current version) are done on the same visit.

## Real samples

As in stages 1 and 2: `samples-external/` (never committed) may hold real messages exported by the owner for checking the parser and triage by hand. Fixtures, screenshots and the design screens use invented mail only.

## After the tasks

The orchestrator amends the spec with a "Stage 3 as built" section (§17 step 5), including the new network destinations in §2 and §13 and the decisions above as accepted, and updates the README and `CONTRIBUTING.md`.

## Review notes

Kept by the orchestrator as tasks are reviewed, for task 10 and the "as built" section.

- **Task 0.** Dependabot's pull request failed because its lock file installed vite twice (8.4.4 for the interface, 8.4.2 at the root for the React plugin and vitest), so the plugin's types and `defineConfig` came from different copies. Fixed with one hoisted vite 8.4.5; nothing pinned back. A plain `npm install` after a vite bump can split it again: check `npm ls vite` after every bump. TypeScript moved from `~7.0.2` to `~7.1.2`. Added `imapflow` 2.15.1 and `postal-mime` 4.2.2: 26 packages, none native, none with an install script, all MIT, MIT-0 or ISC; they pack into `app.asar` with no packaging change. For the mail tasks: imapflow makes its own logger unless given `logger: false` or ours; postal-mime throws past its limits and its defaults are loose (256 nesting levels, 2 MB of headers), and its built-in HTML conversion leaks script and style text on malformed input, so task 3 writes the tokenizer and uses those leaks as fixtures (`html-to-text` was the only library candidate; about a dozen packages and a DOM). Checked by the orchestrator on Linux: lint, typecheck, tests (core 680, shared 126, shell 32, ui 135), build. The sub-session also ran the end-to-end test and the packaged self-test on Linux. Windows and macOS wait for CI on the pull request.
- **Task 1.** Eight screens drawn on a design canvas in Claude and approved by the owner on 2026-12-21; exported to `design/screens/stage-3/` (see its README, which also lists the choices the screens settle).
- **Task 2.** Migration 005 adds `mailboxes`, `emails`, `email_attachments` (its own table, so an import run and its email link both ways), `contacts`, `feedback` and `secrets`. Secrets: AES-256-GCM, a random 12-byte nonce per write, keys from HKDF-SHA-256 over the database key with the labels `aide/secrets/v1/mail-password` and `aide/secrets/v1/oauth-refresh-token` (part of the stored format), the mailbox id and purpose bound as associated data. `openStorage()` in `keys.ts` derives them and wipes the database key; `SecretStore` is kept out of `createMailStores()` so no route can reach it. `startCore` does not take `secretKeys` yet: tasks 4, 5 and 8 wire it. Not detected: an older sealed value put back by someone who already holds the database key. The repository has no export, so "absent from an export" has nothing to run against yet (stage 5, backups). Stored beyond the plan: http(s) links, and the headers stage 0 reads, so re-triage needs no server (not in the API). Reasons `shown-by-user` and `hidden-by-user` are per-message corrections that task 7 must keep when re-triaging. A changed server asks for the password again. A message with no `Message-ID` cannot be matched after a UID validity change: task 6 needs a fallback. Stage 4's model keys need their own table or a migration, since `secrets` requires a mailbox. Rulings by the orchestrator for task 7, from the approved screens: mail from a sender marked as a bank is shown in Important (reason `sender-bank`); the interface states the importer's real size limit (16 MiB), not the 10 MB drawn. Open for the owner: whether a domain rule covers subdomains (built: exact domain only), and whether `feedback` rows, which keep the sender's address and the previous result, should be deleted with their mailbox (built: kept). Checked by the orchestrator: lint, typecheck, tests (core 720, shared 180, shell 32, ui 135), build; the secrets store and key handling read line by line.
- **Task 3.** `parseMessage(raw, limits?)` and `extractPart(raw, part)` in `mail/parse/`, never rejecting; `htmlToText`, `chooseText` and `snippetOf` exported for a sync that fetches parts separately. Limits: message 36 MiB, 1,000,000 lines, headers 256 KiB, nesting 10, 256 parts, one text part 2 MiB decoded, an extracted part 16 MiB. The text part wins unless it is empty, is HTML in the wrong part, or is a stub (under 300 letters and digits while the HTML has three times as many). Links carry `host` and `mismatch` (label names another host, or the URL carries a user name); the contract's link gained `mismatch`. `mime.ts` reads postal-mime's internal tree and switches off its internal conversion step, since the public API gives neither part numbers nor the raw parts; `mime.test.ts` fails if a bump moves either, so run it on every postal-mime update. Attached messages are listed, not opened. Inline images are listed with `inline: true` but the store does not keep the flag: task 10 decides whether logos show as attachments. A hostile 36 MiB base64 body blocks the event loop for about 9 s. Ruling for tasks 4 and 6: fetch the structure and the text parts, never the whole message, which removes that case and matches "only a statement attachment is ever fetched"; check a fetched part's name and size against the list, since a server may number parts of broken MIME differently. Checked by the orchestrator: lint, typecheck, tests (core 835, shared 180, shell 32, ui 135), build; the converter probed by hand with unclosed script and style, a mismatched link, `javascript:` and `data:` links, nested and entity-encoded script tags: no tag, script text or non-http link came out.
- **Task 4.** `connectMailbox()` in `mail/connector/` returns a `MailConnection` (`openInbox`, `listUids`, `findMissing`, `fetchHeads`, `fetchTexts`, `fetchAttachment`, `idle`, `close`); `parseFetched()` in `mail/parse/fetched.ts` turns heads and text parts into the parser's result. `imap.ts` is the only file holding an imapflow client. TLS: implicit, or STARTTLS made mandatory (`doSTARTTLS: true`; imapflow would otherwise go on in the clear), TLS 1.2 at least, `rejectUnauthorized: true` set explicitly. Tests trust a committed test-only authority (`test/fixtures/tls/`, private key public on purpose, authority key deleted) through a second argument that `index.ts` never passes; a source test fails on any other call. Later services take `ConnectMailbox` as an option. The socket guard is in `test/offline.ts`; it does not cover processes a test spawns. ID sends only the name "Aide". A timeout is `unreachable` with reason `timeout`; `sign-in-expired` is task 5's. The scripted server is `test/mail/imap-server/` (see its README). For task 6: `since` works by day in the server's zone, so ask a day more; retry one UID at a time when a server refuses a whole FETCH; one call at a time per connection. Presets are from memory, all port 993 with TLS (`imap.gmail.com`, `outlook.office365.com`, `imap.fastmail.com`, `imap.mail.me.com`); the Outlook host for personal accounts, iCloud's user name and the wording of each provider's refusals are checked in task 11. Checked by the orchestrator: lint, typecheck, tests (core 921, shared 180, shell 32, ui 135), build; the TLS options, logger and entry point read.
- **Task 5.** `createMicrosoftSignIn()` in `mail/connector/oauth/` gives `signIns.start/get/cancel`, `connect(mailbox)` for the sync (a token, one refresh and retry when refused), `tokens.get`, `setApplicationId` and `stop`. Authorization code with PKCE (S256) and `state` at `login.microsoftonline.com/common`, scope `https://outlook.office.com/IMAP.AccessAsUser.All offline_access` and nothing else, so the user types the address: the Outlook step gains an address field that the approved screen lacks (ruling: accepted, it keeps the consent to two permissions; task 9 draws it like the Gmail step's field). The listener binds 127.0.0.1 and ::1 on one OS-chosen port, answers only `GET /` with Host `localhost:{port}` and the right state, and closes on the first valid answer, on cancel or after 10 minutes. The interface gives the shell a sign-in id, never an address; the shell asks the core and opens the page only if it is exactly Microsoft's authorize URL with a query (`microsoft-page.ts`). `security.ts` still opens any http(s) link the interface navigates to, as before. The refresh token is stored on success with the mailbox in one transaction, and removed when Microsoft says the grant is dead or the application id changes. "Sign-in needed" is a `MailConnectorError` with code `sign-in-expired`. The shipped application id is a placeholder (`oauth/config.ts`, `MICROSOFT_APPLICATION_ID`): no sign-in starts until the owner's id is there or in Settings (`MAIL_APPLICATION_ID_MISSING`). A single-tenant id in the override will probably not work without a tenant setting (not built). `startCore` does not create the sign-in object yet (task 8; it needs `secretKeys` and a fetch that accepts POST). Nothing of Microsoft's behaviour could be checked: task 11 checks personal and work accounts through `/common`, the runtime port in the redirect, `prompt` with `login_hint`, the answer when IMAP is off (a plain refusal would read as `other-account`), the host for personal accounts, and token rotation. Checked by the orchestrator: lint, typecheck, tests (core 989, shared 180, shell 66, ui 135), build; the shell gate, its wiring and the configuration read.
- **Task 6.** `MailSync` in `mail/sync/` (`start`, `restart`, `remove`, `syncNow`, `status`, `withConnection`, `stop`), one worker and one connection per mailbox, wired into `startCore` with `CoreOptions.mail` and `microsoftFetch`; it stops before the sign-in object and the database. Batches of 50; emails, the triage hook and the cursor commit in one transaction. The first run fixes `lastUid` at the newest message and reads the window newest first; the window starts `backfillDays` before the mailbox was added and never moves, so mail never becomes gone for its age. IDLE is re-sent every 9 minutes; a full check for new and gone mail runs every 15. Retries: `unreachable` and `server-error` back off from 10 s to 15 min with up to 25 % jitter; `certificate-refused` and `no-encryption` are "cannot connect" with a retry every 6 h (ruling: confirmed, a new sign-in would not help and the screens have only these two failure states); `imap-disabled` is "sign-in needed" with a retry every 6 h; a refused password or expired sign-in is never retried by itself, not even after a restart, only by "sync now" or a new sign-in. After a UID validity change rows are matched by Message-ID and Date, or by sender, subject and Date when there is no Message-ID, and keep their id, handled state and triage. A message the parser or the server refuses is stored blank or skipped after bounded tries; the cursor still moves. For task 7: `onStored(emailIds, mailboxId)` runs inside the storing transaction, synchronous, database only, not called for re-matched mail; statements go through `withConnection`, and resuming pending statements at core start is task 7's. For task 8: save then `restart(id)`; remove is `await remove(id)`, `tokens.forget(id)`, delete the row, then the events. `startTestCore` now defaults to `mail: false`. `main.ts` has no way to trust the test authority: task 9's end-to-end step needs one. Not checked: real providers in IDLE, throttling, a token expiring mid-session, the computer sleeping. Checked by the orchestrator: lint, typecheck, tests (core 1031, shared 180, shell 66, ui 135), build, and the end-to-end test, which failed on its list of bridge actions since task 5 (`openMailSignIn` added; the list in `e2e.mjs` corrected by the orchestrator, then 7 steps pass); the retry policy read.
- **Task 7.** Pure triage in `mail/triage/`; order: the user's correction of that message, sender rules (address, then longest domain; a domain rule covers its subdomains, by the orchestrator's ruling pending the owner's word), headers, then not sorted. Headers: auto-reply and other `Auto-Submitted` are automated; a no-reply address without `List-Unsubscribe` is automated; a discussion list (`List-Post` with an address, or `Precedence: list` without `List-Unsubscribe-Post` or `Feedback-ID`) is left unsorted; `List-Unsubscribe` or `List-Id` is a newsletter; `Precedence: bulk` or `junk` with neither is a promotion. Headers cannot tell a newsletter from marketing, so most marketing mail reads "Newsletter". Re-triage is one transaction, about 400 ms for 10,000 rows when all change, and also runs at core start. `MailService` (`mail/service.ts`) carries corrections, rules, importance and the statement actions for task 8. Statements in `mail/statements/`: candidates by extension (`.csv`, `.ofx`, `.qfx`, `.qbo`, `.qif` from anyone; `.xml` and `.txt` only from a bank); the import and the state change are one transaction; bytes waiting for a column check stay in memory only (32 MiB at most) and are fetched again when needed; a sender newly marked as a bank leaves existing statements offered; never-show on a bank sender hides the mail but still imports its statements. There was no import undo to reuse: `MoneyService.undoImport(runId)` and migration 006 (`import_runs.undone_at`) were added; it deletes only rows carrying that run's id, and an account the run created if it is empty and untouched; an undone file is never imported again by itself. Task 8 adds its route. A bug of task 6 was fixed in `sync/worker.ts`: `withConnection` called as the sync entered IDLE could wait 9 minutes. For task 10, codes with no wording on the screens: `list-id`, `auto-generated`, `shown-by-user`, `hidden-by-user` and most statement errors; the "(PDF)" refusal drawn on the Statement screen cannot happen, since a PDF is never a candidate. Risk for the owner: a bank is recognised by its From address alone, so a forged sender could get a statement imported (it can be undone); SPF and DKIM results are not read. Not checked: real bank mail; a quoted-printable attachment near 16 MiB may be refused wrongly. Checked by the orchestrator: lint, typecheck, tests (core 1192, shared 180, shell 66, ui 135), build, the end-to-end test; `undoImport` and its store read.
- **Task 8.** Routes in `server/routes/mailboxes.ts` and `mail.ts`; `Mailboxes` (`mail/mailboxes.ts`) is the only thing behind the API that holds the `SecretStore`; read models in `mail/queries.ts`. Adding a mailbox connects and opens the inbox first (30 s at most, one test per address, three overall), then one transaction creates the mailbox and stores the secret; a failed or cancelled test leaves neither row. Contract changes against task 2's draft: keyset paging (`cursor`, `nextCursor`, `since`) for emails; the overview carries Today's mail data, `dataMode` and `filteredSince`; `EmailDetail.imports`; a required `host` on links; `newCount` on a statement; `backfillDays` in the mailbox patch; `email` on import history items; presets and import undo routes; codes `MAIL_TEST_IN_PROGRESS`, `STATEMENT_GONE`, `STATEMENT_REFUSED`. A manual host is a host name or a dotted IPv4 address, private and loopback allowed for self-hosted servers; URLs, paths, IPv6 and numeric forms are refused. An address cannot be changed (remove and add); only `other` mailboxes can change server. There is no sign-in event: the interface polls. Found and fixed in existing code: the bank profile routes used a slash-matching parameter that works in only one of Hono's two routers, and adding a route switched routers (now two plain parameters; a malformed id answers 400, not 404); the core's shutdown waited about 3 s after a just-answered request, near the shell's 5 s kill (idle connections are now closed until none is left). Not limited: how often connection tests are repeated one after another. Not checked: moving a mailbox to another server that reports the same UID validity. Checked by the orchestrator: lint, typecheck, tests (core 1240, shared 215, shell 66, ui 135), build, the end-to-end test; the two fixes read.
- **Task 9.** Mailboxes in Settings, the add dialog, new password, sign in again and remove, under `ui/src/components/mail/`; the client and hooks for every task 8 route in `lib/core.ts` and `lib/mailQueries.ts` (keys `mailKeys.*`); wording and validation as pure functions in `lib/mailboxModel.ts`. Passwords bypass React Query, whose cache would keep them, and are cleared on close. Differences from the approved screens: the privacy sentence reads "are only sent to your mail provider" (the drawn "never leave this computer" was not true); the "Step" labels were canvas annotations and are left out; the Outlook step has its address field; the application id is saved with a button, since a change signs Outlook mailboxes out; the read-back period applies to mailboxes added later, with no per-mailbox control; with IMAP switched off the row offers "Try now". The end-to-end test gained a mail step on the scripted server: it trusts the test authority through Node's own `NODE_EXTRA_CA_CERTS` for that launch (first proving the server is refused without it), and loads the TypeScript server with Node's type stripping (`shell/test/load-ts.mjs`, an ExperimentalWarning). The shell passes the user's non-`AIDE_` environment to the core, so that variable works in production as in any Node program; nothing in Aide sets it. For task 10: an email marked handled leaves a `status=open` list on refetch, and keeping it visible at reduced emphasis is the Inbox's job; the palette entries are task 10's. Help steps and links for Gmail, Fastmail and iCloud are from memory: task 11 checks them. Checked by the orchestrator: lint, typecheck, tests (core 1240, shared 215, shell 66, ui 231), the end-to-end test (8 steps); three of the 152 screenshots looked at (the section in dark English at 1440, a refused Gmail password in light French at 390, the Outlook waiting state), all matching the screens.
- **Task 10 and the stage review.** The Inbox, importance settings, statement states, Today and Money's recent imports on real mail, with one rendering path for real and sample mail (`lib/mailData.ts`, `lib/mailModel.ts`); recaps, reply drafts and the prototype's stored mail state removed. Migration 007 stores which images sit in the text, so logos are not listed as attachments. Differences from the approved screens: a "Not important" button in the reader; "Undo this import" asks for confirmation, since nothing can redo it; list and reader are separate screens below 1020 px; "Show N more" loads 20 at a time; nothing is selected when the Inbox opens. The design system gained eleven component entries, the `size-touch` token and four README rules (files only; its Claude artifact is not republished). The end-to-end test's last step is the stage's "done when" on the scripted server, including a restart, a hostile email shown as text, nothing marked read and only allow-listed commands. Review by the orchestrator on 2026-12-21: lint, typecheck, tests (core 1241, shared 215, shell 66, ui 269), build, the end-to-end test (9 steps) and the unpacked Linux package all pass; four of the 320 screenshots looked at full size (the reader in dark English, importance settings in light French, an imported statement at 390 px in dark French, Today in dark English), matching the screens. Seen: the floating "Ask Aide" button covers the end of a row while a long page scrolls under it, as it did in stage 2. The spec gained §22 and the new destinations in §2 and §13; the README and `CONTRIBUTING.md` are updated. Left for the owner: the SPF and DKIM check before an automatic statement import, `feedback` rows outliving their mailbox, the Microsoft application id, and task 11.
