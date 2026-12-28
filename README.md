# Aide

[![CI](https://github.com/Puffinnois/aide/actions/workflows/ci.yml/badge.svg)](https://github.com/Puffinnois/aide/actions/workflows/ci.yml)
[![Licence: AGPL-3.0-or-later](https://img.shields.io/badge/licence-AGPL--3.0--or--later-blue.svg)](LICENSE)

Aide is a personal secretary that runs on your own computer. It is meant to read your email and your bank transactions, tell you only what deserves your attention, prepare follow-ups such as reminders and reply drafts, and answer questions about your admin life.

It is open source and self-hosted: each person runs their own copy with their own credentials, and the project never operates a server that holds anyone's data.

![The Today view, running on sample data](docs/today.png)

*The Today view of the sample-data prototype. Every name, amount and message in it is invented.*

## Status

Aide is at **stage 3 of 7**: the foundation, the money core, the money interface and email are built. Email has been tested against a scripted mail server only; the check on real Outlook and Gmail accounts is still to run. It is not ready for everyday use: the model layer and the secretary features are still to come.

What exists today:

- A desktop app (Electron) that keeps running in the tray, with a Windows installer that installs for your user without administrator rights and updates itself from this project's GitHub releases (it asks before installing).
- A core service that the app starts in the background, with an encrypted database and a local API that only the interface can call.
- **Your money, from statement files.** Import bank statements (OFX, QFX, CAMT.053, QIF, CSV) by dropping them on the window, picking them, or saving them into a watched folder. Aide asks once how to read an unknown CSV, never imports the same transaction twice, and shows your accounts, balances, a 30-day forecast with its lowest point, recurring payments, a monthly estimate by category, alerts (missed, unusual, duplicate or changed payments, low balance) and your transactions. Accounts in several currencies are totalled with the European Central Bank's daily rate.
- **Your email, read only.** Add a mailbox (Gmail, Fastmail or iCloud with an app password, any IMAP server with a password; Outlook with Microsoft's sign-in once the project's application id is registered). Aide reads the last 30 days of the inbox and keeps it in sync, never marking, moving or sending anything. Bulk mail is set aside with the reason shown, you can always show or never show a sender, and a statement attached by a sender you mark as a bank is imported into Money. Mail is shown as text; nothing is ever loaded from the sender.
- English and French throughout, dark and light themes, a command palette (Ctrl K), and a sample-data mode for exploring without your own files.

What does not exist yet:

- Connections to banks. Reminders still show invented sample data.
- Sorting mail by importance: without a model, mail that is not bulk and has no rule is listed as "not sorted".
- Any model (LLM) integration: no recaps, no daily briefing, and the Ask Aide panel answers every question with the same locally computed summary.
- The approval queue, scheduler, notifications and backups.
- Installers for macOS and Linux.

The [roadmap](#roadmap) below shows when each part is planned.

## Principles

These are commitments from the [design spec](docs/specs/2026-12-10-aide-design.md). Several govern features that do not exist yet; they are listed so you know what the project will and will not become.

- **Local first.** All your data lives in one encrypted database on your computer. The only outbound connections will be to your mail server, the model provider you choose (which can be a local model) and any connector you enable.
- **Encrypted.** The database is encrypted with SQLCipher. Its key is kept by your operating system's keychain, or derived from a passphrase when there is no keychain.
- **No telemetry.** No analytics, no usage data, no tracking. Aide makes two requests on its own: the check for a new version (always on, spec §12.1) and, only when your accounts use more than one currency, the European Central Bank's daily exchange rates (§7.8). Neither sends anything about you.
- **Never moves money.** Aide does not pay bills, make transfers or place trades, and does not log in to bank websites. This is out of scope permanently.
- **Nothing consequential without approval.** Every outward action goes through an approval queue unless you raise the autonomy level for that specific capability. Actions prompted by the content of an email always need your approval.
- **Email is untrusted input.** The part of Aide that reads incoming mail has no ability to act.
- **Works with a file.** Every money feature must work for someone whose only bank integration is importing a statement file.

## Installing on Windows

Aide is not ready for everyday use yet (see [Status](#status)). When a release is published, this is how to install it.

1. Download `Aide-Setup-<version>.exe` from the [Releases](https://github.com/Puffinnois/aide/releases) page.
2. Open it. The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**. The project does not sign its installer ([design spec](docs/specs/2026-12-10-aide-design.md), §18), so Windows cannot name a publisher.
3. Keep **Only for me**, the default. Aide installs in your user folder (`%LOCALAPPDATA%\Programs\Aide`) without administrator rights, and adds a Start menu entry and a desktop shortcut.

Your data lives in `%APPDATA%\Aide`: the encrypted database, and the files that tell Aide where its key is. Uninstalling Aide (Settings > Apps > Installed apps) removes the program and its shortcuts and **keeps this folder**, so reinstalling finds your data again. To remove your data too, delete the folder yourself after uninstalling. Imported statements stay in the import folder you chose (`%USERPROFILE%\Aide\Import` by default).

Only Windows (64-bit) has an installer for now. macOS and Linux packages will come later; until then, run Aide from source.

## Running from source

You need [Node.js](https://nodejs.org/) 22 or later and npm.

```bash
git clone https://github.com/Puffinnois/aide.git
cd aide
npm install
npm run dev
```

`npm run dev` starts the desktop app in development mode. On first launch it creates its encrypted database; if your system has no keychain available, it asks you to choose a passphrase.

To look at the interface without Electron, run `npm run dev:web` and open the address it prints. This mode uses sample data only.

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Builds all packages |
| `npm run typecheck` | Type-checks all packages |
| `npm test` | Runs the unit tests |
| `npm run lint` | Lints the code |
| `npm run dist:win` | Builds everything, then the Windows installer in `packages/shell/release/` |
| `npm run dist:dir` | Builds everything, then an unpacked app for the current system in `packages/shell/release/` |

### Building the installer

The Windows installer is built with [electron-builder](https://www.electron.build/) from `packages/shell/electron-builder.yml`. Build it on Windows with `npm run dist:win`; from Linux or macOS it needs Wine, so the project builds it on GitHub's Windows runners instead. Every pull request builds it, runs the packaged app's self-test and keeps the installer as a workflow artifact for a week.

The self-test checks a packaged app without touching your data. It starts the core from the package in a new temporary folder, opens an encrypted database, runs the migrations, loads the shipped bank profiles, imports a small invented statement, prints a one-line JSON report, removes the folder, and exits with 0 when every check passed:

```bash
packages/shell/release/win-unpacked/Aide.exe --self-test=report.json
packages/shell/release/linux-unpacked/aide --self-test                   # Linux, with a display
packages/shell/release/linux-unpacked/aide --ozone-platform=headless --self-test   # Linux, without one
```

A release is made by pushing a tag that matches the version in `package.json` (for example `v0.2.0`). The release workflow tests, builds and self-tests the installer on Windows and leaves a draft release with the installer, its blockmap and `latest.yml`; nothing reaches installed copies until the draft is published.

![The Money view, running on sample data](docs/money.png)

*The Money view of the sample-data prototype: balance forecast, alerts and monthly estimate, all from invented transactions.*

## Roadmap

Each stage ends with the app runnable and the tests passing. From spec section 17:

| Stage | Delivers |
|---|---|
| **0. Foundation** (done) | Repository in packages, licence, CI, Electron shell opening the prototype interface, core service with the encrypted database and API contract, design system |
| **1. Money core** (done) | Statement import (OFX, QFX, CAMT.053, QIF, CSV), bank profiles, watched folder, deduplication, balances, merchants and categories, all money analysis and alerts |
| **2. Money interface** (done) | The Money view on real data, import flow, account management, and the Windows installer with in-app updates. Goal: from an empty app to a forecast using only a statement file |
| **3. Email** | IMAP connector (password and OAuth sign-in), sync, rule-based filtering, Inbox on real mail. Outlook and Gmail first |
| **4. Model layer** | Anthropic and OpenAI-compatible providers (including local models), daily budget and meter, email recaps and importance, merchant categorisation, chat assistant with tools, editable memory |
| **5. Secretary** | Scheduler, daily briefing, notifications, approval queue, autonomy settings, activity log, reply drafts, setup flow, backups |
| **6. Extensions** | Bank connector plugins, calendar, PDF statements, phone notifications, markets, sending mail |

## Learn more

- [Design spec](docs/specs/2026-12-10-aide-design.md): what Aide is, how it is built, and what each stage delivers. It is the source of truth for the project.
- [CONTRIBUTING.md](CONTRIBUTING.md): repository layout, setup, conventions and how to send a change.
- [SECURITY.md](SECURITY.md): how to report a vulnerability privately, and the security model.
- [Code of conduct](CODE_OF_CONDUCT.md).

## Licence

Aide is free software, licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).
