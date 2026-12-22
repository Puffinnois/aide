# Contributing to Aide

Thank you for your interest. Aide is at an early stage (see the status section of the [README](README.md)), so the most useful contributions right now are bug reports, review of the security model, and small fixes. For anything larger, open an issue first so we can agree on the approach before you spend time on it.

By taking part you agree to follow the [code of conduct](CODE_OF_CONDUCT.md). Security problems go through the private process in [SECURITY.md](SECURITY.md), never a public issue.

## How the project is built

Aide is built in stages against a written design: [docs/specs/2026-12-10-aide-design.md](docs/specs/2026-12-10-aide-design.md). The spec says what the app is, what it will never do, and what each stage delivers (section 17). Each stage ends with the app runnable, the tests passing, and the spec amended to match what was actually built.

In practice this means:

- A change should fit the current stage or fix something that already exists. Features from later stages are welcome as discussion in an issue, but a pull request that builds stage 4 while stage 1 is in progress will probably wait.
- If a change contradicts the spec, say so in the pull request. Either the change or the spec needs to move, and that is a decision to make in the open.

## Repository layout

One repository with npm workspaces (spec section 5.1):

| Package | What it is for |
|---|---|
| `packages/shared` | Types, the API contract between core and interface (zod schemas), date and money helpers |
| `packages/core` | The background service: encrypted database, migrations, the local HTTP and WebSocket API, the money core (statement parsers, import, merchants, analysis, alerts, watched folder) and mail (`src/mail`: the IMAP connector and Outlook sign-in, message parsing, sync, rule-based triage, statement attachments). The model layer, the agent and the scheduler are added here in later stages |
| `packages/ui` | The React interface, built with Vite: Money, Today, Accounts and Settings on the core's data (sample data until you import a statement); Inbox and Reminders still on sample data |
| `packages/shell` | The Electron app: window, tray, start at login, notifications, keychain. It starts the core and loads the interface |
| `packages/connectors-*` | Optional connector plugins, one package each. None exist yet (stage 6) |

Other folders: `profiles/` holds the bank profiles shipped with the app, `docs/` holds the spec, the stage plans and screenshots, `design/` holds the design system (tokens and component references) that the interface follows.

## Setting up

You need Node.js 22 or later, npm and Git.

```bash
git clone https://github.com/Puffinnois/aide.git
cd aide
npm install
```

`npm install` also downloads Electron for your platform.

Useful commands, all run from the repository root:

| Command | What it does |
|---|---|
| `npm run dev` | Runs the desktop app in development mode |
| `npm run dev:web` | Runs the interface alone in a browser, on sample data, without Electron or the core |
| `npm run build` | Builds all packages |
| `npm run typecheck` | Type-checks all packages |
| `npm test` | Runs the unit tests (Vitest) in every package that has them |
| `npm run lint` | Lints with oxlint |
| `npm run e2e -w @aide/shell` | Builds the shell and drives the desktop app end to end with Playwright. It opens real windows, so it needs a display (on a headless Linux machine, run it under `xvfb-run`) |

The core's tests open an encrypted SQLite database through a native module (`better-sqlite3-multiple-ciphers`). They run under Electron's bundled Node (`ELECTRON_RUN_AS_NODE=1`) so that the native module matches the runtime the app uses. `npm test` handles this; you do not need to set the variable yourself.

## Conventions

- **TypeScript, strict.** All packages compile with `strict` and the other checks in `tsconfig.base.json`. Do not weaken them to make an error go away.
- **Tests with Vitest.** New logic comes with tests. Parsers, deduplication and analysis functions must be tested (spec section 16). Tests must run offline and cost nothing: code that calls a model is tested against recorded responses.
- **The API contract lives in `packages/shared`** as zod schemas. The core validates requests and responses with them and the interface derives its types from them. To change the API, change the schema first; do not define request or response shapes locally in core or interface.
- **English and French.** Every interface string goes through the translation layer (`packages/ui/src/i18n`) and must be provided in both `en.ts` and `fr.ts`. The French text uses "vous". If you cannot write French, say so in the pull request and someone will help, but leave a French entry in place so the build does not break.
- **No telemetry, no new network destinations.** Aide sends no analytics or usage data, and the only outbound connections it may make are the ones listed in the spec (the user's mail server, Microsoft's sign-in service for an Outlook mailbox, the user's chosen model provider, connectors the user enables, and an optional version check). Anything that would add a network destination, including fonts or assets loaded from the network, needs an issue and agreement first.
- **Sample-data mode must keep working.** A new user or contributor must be able to explore every view without connecting an account. If you add a feature, give it sample data.
- **Nothing consequential without approval.** Aide never moves money, and acting features go through the approval model in spec section 11. Do not add shortcuts around it.
- **Few dependencies, especially in the core.** Explain any new dependency in the pull request. The lockfile is committed; keep `package-lock.json` changes limited to what your change needs.
- **Never commit real data.** No real emails, statements, account numbers, tokens or keys, including in tests, screenshots and issue reports. Test fixtures must be invented or fully anonymised.
- **Style.** Formatting follows `.editorconfig` (two-space indentation, LF line endings). Interface text follows the voice rules in `design/system/project/README.md`: sentence case, plain statements, no exclamation marks, no emoji.

## Pull requests

Before opening a pull request, run from the root:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

CI runs the same checks, plus a build and the unit tests on Linux, Windows and macOS, and the end-to-end test on Linux. Keep pull requests focused on one change, describe what you changed and why, and mention which part of the spec it relates to. The pull request template has a short checklist.

Contributions are accepted under the project's licence, the GNU Affero General Public License v3.0 or later (see [LICENSE](LICENSE)).

## Contributing bank profiles and connectors

Bank profiles can be contributed now. Connector plugins are planned and described here so you know what to expect.

**Bank profiles.** A bank profile tells the importer how to read one bank's CSV export: delimiter, encoding, header row, which column holds what, date format, decimal separator and sign convention (spec section 7.3). Profiles are plain JSON files in `profiles/`, organised by country and bank, and shipped with the app. [profiles/README.md](profiles/README.md) explains the format and how to add or verify one. Most shipped profiles are marked `unverified`: checking one against your own bank's export, or adding your bank, is one of the easiest and most useful contributions. A profile must never contain real transactions; any sample file submitted with it must be invented or fully anonymised.

**Connector plugins (stage 6).** Bank aggregators, and later other email and model providers, will be optional npm packages named `packages/connectors-*` (spec section 15). A bank connector implements a small interface (`setup`, `listAccounts`, `fetch`) and returns raw transactions; normalisation, deduplication and analysis are the same as for an imported file. Plugins receive only a narrow context (secret storage scoped to the plugin, an HTTP client, a logger) and never get database access. The interface will be finalised in stage 6; please do not build against the draft in the spec yet.
