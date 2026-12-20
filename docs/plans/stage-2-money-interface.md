# Stage 2 plan: money interface

Draft written by the orchestrator session on 2026-12-11 from [the design spec](../specs/2026-12-10-aide-design.md), §17 "How each stage is run". Each task below is done by one Opus sub-session, then reviewed by the orchestrator against its acceptance checks before the next one starts. The decisions below were made by the user on 2026-12-11.

## Goal

Spec §17, stage 2: the Money view on real data, the import flow with profile confirmation, account management, Today's money parts, and the Windows installer with in-app updates (§12.1).

Done when: a first-time user can go from an empty app to a forecast using only a statement file; the app is installed on Windows from its installer and moves from one release to the next through its own update, without reinstalling.

## Scope

In: §7.1 item 2 (drag and drop, file picker) and the interface side of item 1 (waiting files, the import folder setting); §7.3 confirmation; §7.8 combined total; §12.1; §14.1 Money and the money parts of Today; §14.3 for every screen touched; the stage 0 and stage 1 items carried forward to stage 2 (§19, §20).

Out, with the stage that owns it:

| Left out | Owner |
|---|---|
| Inbox, reminders and mail on real data. They keep their sample data | Stages 3 and 5 |
| Model calls of any kind, including the CSV mapping fallback | Stage 4 |
| The setup flow (§14.1 Setup). Stage 2 makes the empty app explain how to start; the full first-run flow is stage 5 | Stage 5 |
| macOS and Linux packages | Later (§12.1) |
| Own-credit-card payments as transfers, and the other §20 "carried forward" core limits not listed below | Not scheduled |

## Rules for every task

The fifteen rules of the [stage 1 plan](stage-1-money-core.md#rules-for-every-task) apply unchanged, with these changes:

- Rule 5 becomes: **the only network requests are the update check (§12.1) and the exchange-rate fetch (§7.8)**, each in its own module, each logged, each failing quietly.
- Rule 10 becomes: **sample-data mode stays available** (§16) for a user with no account, and for the views not yet on real data.
- **Interface rules, from §14.2 and §14.3.** Tokens only (no literal colours, sizes or radii). All text through i18n, English and French. Dialogs, menus, popovers, comboboxes and tooltips come from the headless library, not hand-written. Everything keyboard-reachable. Undo instead of confirmation dialogs (except deleting an account, where the core asks for an explicit flag). Loading shows the shape of the content; empty states say what will appear and how to get the first item. Motion at most 300 ms and none under reduced motion.
- **Review gate.** An interface task reports screenshots of the running app in dark and light, English and French, desktop and narrow widths (Playwright against the dev server is fine). The orchestrator compares them with the design and sends back differences.
- **Never run tests or delete anything on the user's Windows machine.** Windows test coverage comes from GitHub's runners. Only the orchestrator touches the Windows host, in task 10, and only with the user's go-ahead.

## Shared decisions

- **Data in the interface.** One typed client for the core API in `packages/ui/src/lib/`, validated with the zod schemas from `shared`, and a small query cache refreshed by the WebSocket events (`import finished`, `alerts changed`, `accounts changed`). The cache is TanStack Query (user decision): paging, invalidation by event and loading states are most of the Money view's work.
- **Headless component library** (§14.3, chosen in this stage). React Aria Components (user decision): complete keyboard and screen-reader behaviour, built-in French date and number handling, unstyled so the tokens stay in charge, actively maintained.
- **Exchange rates** (§7.8). User decision: the European Central Bank's daily reference rates (`eurofxref-daily.xml`), fetched by the core at most once a day and only when accounts exist in more than one currency, stored with their date, and shown as "Rates of 10 Dec from the ECB". It is official, free, keyless and covers EUR, CAD, USD and the other common currencies. This adds one network destination, listed in §2 and §13 when the spec is amended.
- **Sample-data mode.** The interface shows real data when `dataMode` is `live` and sample data otherwise, with a visible "Sample data" label, as now.
- **Packaging** follows the user's Metis project (`~/project/metis`): `electron-builder.yml` (NSIS, per user, no admin, keeps data on uninstall, GitHub publish), `src/main/updater.ts` (electron-updater), `.github/workflows/release.yml`, and `docs/reference/windows-install-check.md`.

## Tasks

Run in this order. Each depends on the ones before it.

### 0. Current libraries

Files: `package.json` files, `package-lock.json`, whatever the upgrades break.

- Upgrade Electron, React, Vite, i18next, lucide-react, playwright-core and the other interface dependencies to their latest stable releases (§14.3). Hono 5 in core is a major: upgrade only if the change is contained, otherwise report it.
- Add the headless library and the query cache chosen above.

Acceptance: lint, typecheck, tests, build and the end-to-end test pass; the app runs as before.

### 1. Design pass (orchestrator with the user)

Not a sub-session. The orchestrator drafts the screens as a design artifact in Claude (standalone claude.ai/design closes 14 Dec 2026) from the existing design system, and the user reviews and approves them before any interface code. Extend the design system in `design/system/` and draw the screens to build:

- Money view on real data: accounts, combined total with the rate date, forecast chart with the safety buffer, alerts, monthly estimate, recurring, transactions table with filters and paging, merchant rename and category.
- Import: drop target over the whole window, file picker, profile confirmation (column mapping preview), the questions a waiting file asks (which account, currency, date order), the result (new, known, conflicting, warnings), waiting files from the watched folder.
- Accounts: list, rename, typed-in balance prompt for an account without one, delete.
- Today's money parts on real data.
- Empty states for an app with no account; loading shapes.
- Settings: import folder, second folder.
- Update ready indicator and "Update and restart".
- Command palette (Ctrl/Cmd K).
- Narrow widths (the stage 0 phone-width gaps, §19).

Done 2026-12-11: the screens are in `design/screens/stage-2/` (see its README), approved by the user. The new patterns they introduce (table, dialog, menu, command palette, toast with undo, skeleton, drop target, update card) are added to the design system in `design/system/` and its Claude artifact during task 9, from what was built.

### 2. Interface foundation

Files: `packages/ui/src/styles.css` and new style modules, `packages/ui/src/lib/`, `packages/ui/src/components/`, fonts.

- Replace the prototype's styles with the design system's tokens, including the display typeface (bundled locally) and the removal of gradients (§19).
- Primitives on the headless library, styled with tokens: button, dialog, menu, popover, combobox, tooltip, table, toast with undo, skeleton.
- The API client and query cache, WebSocket invalidation, error display.
- Command palette shell that navigates between views.

Acceptance: the existing views look like the design system on sample data in both themes and languages; unit tests for the client (schema failures, auth failure, event invalidation); no literal colour in `packages/ui/src` (a lint or test check).

### 3. Core additions for the interface

Files: `packages/shared/src/`, `packages/core/src/`.

- Exchange rates (§7.8, per the decision above) and a combined total in the display currency on the accounts response.
- Settings for the import folder and the optional second folder, applied without a restart.
- Renaming merchants (accounts already rename).
- Anything else the screens from task 1 need that the API lacks; contract first in `shared`.

Acceptance: contract tests for each new or changed route; the rate fetch is tested against a recorded response, offline, including a failed fetch (the total is shown without conversion and says so).

### 4. Money view on real data

Files: `packages/ui/src/views/Money.tsx` and new components.

- Every part listed for Money in task 1, on the core's data, with sample data when `dataMode` is not `live`.
- The forecast's notes (`no-balance`, `credit-card`, `short-history`) explained in place, with the balance prompt where it applies.
- Dismiss and reopen alerts, ignore a recurring series, set a merchant's or a transaction's category, merge merchants; each with undo where the core allows it.

Acceptance: component tests on recorded API responses; the review gate.

### 5. Import flow

Files: `packages/ui/src/`, `packages/shell/src/` (file picker, drop handling).

- Drag and drop onto the window, file picker, upload; `needs-profile` with the mapping preview and confirmation; `needs-input` questions; the result.
- Files waiting in the watched folder, with the same questions.
- Each French and Canadian fixture from stage 1 goes through the flow.

Acceptance: an end-to-end test drops a CSV that needs a profile, confirms it and sees the transactions; the review gate.

### 6. Accounts, Today and settings

Files: `packages/ui/src/views/`, settings.

- Account list and management: rename, typed-in balance, delete (with the core's confirmation flag).
- Today's money parts (balance, forecast, money alerts, coming up) on real data.
- Settings: import folder, second folder, display currency, safety buffer.
- Command palette actions: import a file, go to an account, add a balance.

Acceptance: the stage's first "done when" as an end-to-end test: empty app, one statement file, a forecast on Money and Today; the review gate.

### 7. Packaging and the packaged self-test

Files: `electron-builder.yml`, `packages/shell/`, `.github/workflows/`.

- NSIS installer for Windows x64, per user, no admin, Start menu and desktop shortcuts, uninstall keeps the data folder (§12.1).
- Native modules (SQLite, Argon2) unpacked from the archive; `profiles/` in the resources, its path passed by the shell to the core (§20).
- A packaged self-test mode: open an encrypted database, run the migrations, load the profiles, import a fixture, report, exit. CI runs it on the built installer's app on a Windows runner.
- A release workflow: a tag matching `package.json` tests, builds, self-tests and leaves a draft release with `latest.yml`.
- README: install steps and the SmartScreen warning (no code signing, §18).

Acceptance: CI builds the installer and the self-test passes on Windows; a workflow run on a test tag produces a draft release.

### 8. In-app updates

Files: `packages/shell/src/updater.ts`, `packages/ui/src/` (the indicator), shell–interface bridge.

- electron-updater against the GitHub releases: check at launch and every few hours, always on, background download, sha512 from `latest.yml`; failures logged and retried, never shown as errors.
- The indicator from the design system; nothing installs until "Update and restart", never on quit.
- Before the installer runs, the shell stops the core cleanly (the watcher finishes its file, the database closes).
- Test builds for the update check have their own app id, executable name, product name and data folder, so they can never replace or read a real install.

Acceptance: unit tests of the updater's state machine with a fake updater; the core stop is tested; a test-identity build is produced by a documented command.

### 9. Stage review

Orchestrator: run everything, the screenshots review across themes, languages and widths, and fix-up tasks for what it finds.

### 10. Windows install check (orchestrator, with the user's go-ahead)

On the user's Windows machine, installer and app actions only, never tests, never anything outside the app's own folders: install without admin rights, first launch, tray, the OS keychain, start at login, the watched folder, then an update from one test-identity version to the next, then an uninstall that keeps the data folder. Results go in `docs/reference/windows-install-check.md`.

## Real samples

As in stage 1: `samples-external/` (never committed) is for checking the import flow against real bank output. Fixtures and screenshots use invented data only.

## After the tasks

The orchestrator amends the spec with a "Stage 2 as built" section (§17 step 5), including the new network destination, and updates the README and `CONTRIBUTING.md`.

## Review notes

Kept by the orchestrator as tasks are reviewed, for task 9 and the "as built" section.

- **Task 0.** Most libraries were already current. Hono stays on 4: `@hono/node-ws` 1.3.2 declares `hono ^4.6.0`; hono 5 also needs Node 22.12. `@types/node` stays on 22, the lowest Node the tooling runs on (Electron 45 runs Node 24). The Electron end-to-end test cannot run on the development machine without `xvfb`; CI runs it.
- **Task 2.** Tokens live in `packages/ui/src/styles/tokens.css`, checked against `tokens.json` by a test, which also refuses literal colours elsewhere in `src/`. Not yet in the design system, for task 9: `--scrim`, `--avatar-1…8`, `--avatar-ink`, the motion durations, and size tokens (control heights, icon tiles, sidebar width, chart text), or else §14.3's "no literal sizes" narrowed to colours, radii and type. Where the screens and the older component notes differ (button height and weight, nav edge, uppercase table headers, pill size), the screens won. The UI bundle is 837 kB (256 kB gzipped), mostly react-aria; it loads from disk. The orchestrator added forecast and estimate invalidation on `settings.changed`.
- **Task 3.** Rates: `packages/core/src/money/rates/` (ECB fetch through an injected fetch, redirects refused, 64 KiB cap, once per local day, an hour after a failure, never in a request) and migration 003; conversion in `packages/shared/src/rates.ts` with BigInt, one division, half away from zero. A fetch happens when any account's currency differs from the display currency (broader than the plan's wording). `AIDE_RATES=off` switches it off; core tests refuse any non-loopback fetch. `GET /v1/accounts` returns `{ items, total }`; new `GET /v1/estimate` across accounts; account `numberEnding`, `lastDataDate`; transaction `merchantName`, `uncategorised`, page `combined`; CSV preview counts; `needs-input.dates` and `datesFollowOn`; `ImportSettings.downloadsFolder`; a transaction's category can be withdrawn (`null`). The safety buffer is still not converted for foreign-currency accounts. Screen copy to correct in tasks 4–6: the balance dialog must not promise that a card's payment is forecast from the current account (own-card payments are not recognised as transfers, §20); "Committed this month" is the monthly-normalised figure, so label it "Committed each month"; the merchant toast must not state a count of recategorised transactions. The shell must pass `AIDE_DOWNLOADS_DIR` (its env filter drops `AIDE_` variables) and provide "Open the folder" (tasks 5–6).
- **Task 4.** Money view in `packages/ui/src/views/Money.tsx` and `components/money/`; one rendering path, with `lib/sampleMoney.ts` turning the sample store into the API's shapes and `lib/moneyData.ts` choosing live or sample. Pure shaping in `lib/moneyModel.ts` and `lib/chartLayout.ts` (labels dropped when they would collide; compact chart below 480 px). Testing Library is not a dependency: tests cover the shaping and the adapter on responses recorded from a real core. Bundle 980 kB (295 kB gzipped). Left for later tasks: the header's "Manage accounts" and "Import a statement" and the gap alert's "Import the missing period" (tasks 5–6); the Money nav badge still counts sample alerts on live data, Today still uses the old chart and alert rows (task 6); the no-account empty state is never reached because a user with no account sees sample mode (task 6 must show Empty.dc.html first, with sample data as a choice). An imported account without a name is named after its bank profile ("BPCE (Banque Populaire, Caisse d'Épargne)"), which is long; task 6 should give a better default label or prompt a rename. No typed-in balance undo (the core cannot remove one); merge undo detaches only the merged key.
- **Task 5.** Import flow: `lib/importFlow.ts` (pure steps, profile mapping, errors, waiting-file model), `lib/importer.ts` (`useImporter().start()`), `components/import/` (provider with window drop target and picker, dialog, column check), `components/money/WaitingFilesCard.tsx`. Shell: `AIDE_DOWNLOADS_DIR` passed to the core; `openImportFolder()` takes no argument and opens only the folder the core reports, after checking it is an absolute directory. Every stage 1 fixture went through the flow on a real core; a headless-Chromium run of the new e2e step passes, and the Electron step in `packages/shell/test/e2e.mjs` is for CI. Fixed a crash in the transactions table when a second account appeared (React Aria row cache). Left: no route previews an edited profile, so totals after a column change say "counted at import"; task 2's `useUploadImport` and `useImportWaiting` are now unused (remove in task 9); the column check has no bank-name field and does not offer the core's profile suggestions; UI bundle 1,036 kB (311 kB gzipped).
- **Task 6.** First launch: `lib/moneyMode.ts` (`live`, `sample`, `empty`, `loading`); the sample choice is in local storage and drops when a real account appears; `components/money/EmptyMoney.tsx`. Accounts view (`views/Accounts.tsx`), Today rebuilt (`views/Today.tsx`, `lib/todayModel.ts`), Settings view (`views/Settings.tsx`; preferences moved out of the sidebar, which closes the §19 phone gap), the clock read once (`lib/clock.ts`), the live Money badge, palette actions. Core change: `Account.nameIsDefault` (migration 004; `PATCH { name: null }` restores the default), and the interface labels default accounts by type and number ending ("Current account ••• 4417"). Migration 004 guesses the flag for older accounts from `institution`; accounts whose made-up name came from a profile name with no institution stay marked as user-named (development databases only). The first-launch "done when" passes as a headless run against a real core; its Electron step is in `e2e.mjs` for CI. Folder refusals are matched by English substring because the core sends no code (task 9: add codes). Bundle 1,077 kB (322 kB gzipped).
- **Task 7.** `packages/shell/electron-builder.yml` (the shell is the app package; the root has no `main` or runtime dependencies), wrapper `scripts/electron-builder.mjs` passing the installed Electron version; `npm run dist:win` / `dist:dir`. Profiles, the built UI and a 5-row invented self-test fixture go to `resources/`; native modules unpacked. `Aide --self-test[=report.json]` runs the real core in a temporary folder with a passphrase, imports the fixture, checks encryption and removes the folder with `own-folder.ts` (links removed as links, never entered; tested with a junction on the Windows runner). CI job `package-windows` builds the installer and runs the self-test on every PR; `release.yml` on `v*` tags makes a draft release with `gh`. `tar` overridden to ^8.1.7 because electron-builder 26 pulls a `tar` 7 with high advisories. asar 4.4 MB. The orchestrator made the core load Argon2 only on the passphrase path: its Windows binary needs the Visual C++ runtime, which CI runners have and a clean machine may not. Still open: `app.setAppUserModelId` (for notifications, stage 5); appId `com.yhabie.aide` is fixed at the first release.
- **Task 8.** `packages/shell/src/updater.ts` (state machine, no Electron import) and `updates.ts` (electron-updater, packaged Windows only, imported lazily; log in `<data>/updater.log`). Checks at launch and every 4 h; after a failure 30 min, doubling to 4 h; none once ready. The renderer sees only `none`, `ready`, `installing`. "Update and restart" (`bridge.installUpdate()`, own top frame only) stops the core (up to 30 s; the watcher finishes its file, the database closes), then `quitAndInstall(true, true)`. Nothing is relaxed for unsigned builds: sha512 is always checked; the publisher check only runs when `app-update.yml` has `publisherName`, which an unsigned build lacks. Card in the sidebar foot and a tray item. Test-identity builds (`npm run dist:update-test -- 0.1.1`, `check-installer-identity.mjs`, workflow `update-test-builds.yml` on `workflow_dispatch` or `check/**`): own app id, name, executable, data folder, import folder, updater cache, and a loopback generic feed; versions 0.1.1 and 0.1.2. The default import folder is now `~/<app name>/Import`, set by the shell, so a test build never watches the real folder. Left: the uninstaller keeps `%LOCALAPPDATA%\aide-updater` (Metis removes it with `customUnInstall`); the NSIS identity check has not run yet.
- **Task 10 (first run).** Results in `docs/reference/windows-install-check.md`. Install, first launch, keychain, encryption, watched folder, download, verification and "Update and restart" with data kept all pass on Windows 11. Left to the owner: tray menu, start at login, uninstall (done by hand on 2026-12-12, all passed). Polish for task 9: Money's lede reads "€0.00 across 0 of 1 accounts" when the only account has no balance.
- **Task 9.** Design system: size, motion and avatar groups, a scrim colour, half spacing steps, a `large` text style and fourteen component entries, generated by `design/system/build.py`; "tokens only" narrowed and written down in its README ("Tokens and literal sizes"), enforced by `tokens.test.ts`. Ten folder-refusal codes from the core; Money's summary when accounts have no balance; lint at 0 warnings (store and settings split into hook and provider files). A full screenshot pass (184 shots, every view, both themes, both languages, both widths) fixed the segmented control's selected state, palette truncation, a French button overflow and three phone-width layouts. The Claude artifact of the design system was republished on 2026-12-12.
- **Wrap-up (2026-12-20).** The tag `v0.1.0` ran the release workflow and left a draft release (installer, blockmap, `latest.yml`), not published. From the list carried forward: the column check's preview routes (`POST /v1/imports/preview`, `POST /v1/watch/waiting/:id/preview`; `previewCsvWith` in `profiles/match.ts`, `FolderWatcher.waitingBytes`, `useCsvPreview`, `previewWanted` and `shownPreview` in `lib/importFlow.ts`), its bank-name field and the profile suggestions; `build-resources/installer.nsh` removing the updater cache on uninstall; `app.setAppUserModelId` from `extraMetadata.appUserModelId`, compared by the identity check; `trueMinus` in `lib/format.ts`; Dependabot ignore rules for Hono 5 and `@types/node` majors. `useBankProfiles` now runs whenever a core is connected. Not checked on Windows: the uninstall cleanup and the app user model id. Still open: an update of the real Aide between two published releases; SmartScreen, the install pages and update steps 9.6, 9.7, 9.9 and 9.10 of the install check.
- **Real update (2026-12-20).** `v0.1.0` and `v0.1.1` published; the real Aide installed from the 0.1.0 release page and updated itself to 0.1.1 from GitHub with its data kept (install check, run of 2026-12-20). The stage's second "done when" is met. To confirm: who pressed "Update and restart" on that run. Still open: SmartScreen as a new user sees it, a quit from the tray before installing, "What's new", and the uninstall of 0.1.1.
