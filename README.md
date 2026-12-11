# Aide

[![CI](https://github.com/Puffinnois/aide/actions/workflows/ci.yml/badge.svg)](https://github.com/Puffinnois/aide/actions/workflows/ci.yml)
[![Licence: AGPL-3.0-or-later](https://img.shields.io/badge/licence-AGPL--3.0--or--later-blue.svg)](LICENSE)

Aide is a personal secretary that runs on your own computer. It is meant to read your email and your bank transactions, tell you only what deserves your attention, prepare follow-ups such as reminders and reply drafts, and answer questions about your admin life.

It is open source and self-hosted: each person runs their own copy with their own credentials, and the project never operates a server that holds anyone's data.

![The Today view, running on sample data](docs/today.png)

*The Today view of the sample-data prototype. Every name, amount and message in it is invented.*

## Status

Aide is at **stage 1 of 7**: the foundation and the money core are built. It is not ready for everyday use.

What exists today:

- A desktop app (Electron) for Windows, macOS and Linux that opens the interface and keeps running in the tray.
- A core service that the app starts in the background, with an encrypted database and a local API that only the interface can call.
- The money core, inside that service: import of bank statements (OFX, QFX, CAMT.053, QIF, CSV) from a watched folder or through the API, with no duplicates when exports overlap; merchants and categories; recurring payments, forecast, monthly estimate and alerts. It has no screen yet: it is reachable through the local API only.
- The interface from the earlier prototype (Today, Inbox, Money, Reminders), in English and French. **It still runs entirely on invented sample data.**

What does not exist yet:

- Screens for your own money data. The interface does not show imported statements yet (stage 2), so nothing you see comes from your own data.
- Connections to real email accounts or banks.
- Any model (LLM) integration: no recaps, no daily briefing, and the Ask Aide panel answers every question with the same locally computed summary.
- The approval queue, scheduler, notifications and backups.

The [roadmap](#roadmap) below shows when each part is planned.

## Principles

These are commitments from the [design spec](docs/specs/2026-12-10-aide-design.md). Several govern features that do not exist yet; they are listed so you know what the project will and will not become.

- **Local first.** All your data lives in one encrypted database on your computer. The only outbound connections will be to your mail server, the model provider you choose (which can be a local model) and any connector you enable.
- **Encrypted.** The database is encrypted with SQLCipher. Its key is kept by your operating system's keychain, or derived from a passphrase when there is no keychain.
- **No telemetry.** No analytics, no usage data, no tracking. At most an optional version check.
- **Never moves money.** Aide does not pay bills, make transfers or place trades, and does not log in to bank websites. This is out of scope permanently.
- **Nothing consequential without approval.** Every outward action goes through an approval queue unless you raise the autonomy level for that specific capability. Actions prompted by the content of an email always need your approval.
- **Email is untrusted input.** The part of Aide that reads incoming mail has no ability to act.
- **Works with a file.** Every money feature must work for someone whose only bank integration is importing a statement file.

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

There are no packaged releases or installers yet.

![The Money view, running on sample data](docs/money.png)

*The Money view of the sample-data prototype: balance forecast, alerts and monthly estimate, all from invented transactions.*

## Roadmap

Each stage ends with the app runnable and the tests passing. From spec section 17:

| Stage | Delivers |
|---|---|
| **0. Foundation** (done) | Repository in packages, licence, CI, Electron shell opening the prototype interface, core service with the encrypted database and API contract, design system |
| **1. Money core** (done) | Statement import (OFX, QFX, CAMT.053, QIF, CSV), bank profiles, watched folder, deduplication, balances, merchants and categories, all money analysis and alerts |
| **2. Money interface** | The Money view on real data, import flow, account management, and the Windows installer with in-app updates. Goal: from an empty app to a forecast using only a statement file |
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
