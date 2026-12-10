# Security policy

Aide is built to hold a person's email and bank data on their own computer. Security problems are taken seriously, including in this early stage, before real email and bank connections exist.

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue, discussion or pull request.

Use GitHub's private vulnerability reporting: go to the [Security tab](https://github.com/Puffinnois/aide/security) of this repository and choose **Report a vulnerability** (direct link: <https://github.com/Puffinnois/aide/security/advisories/new>). The report is visible only to the maintainers, and the fix can be discussed and prepared in a private advisory.

Please include:

- what the problem is and what an attacker could do with it;
- the version or commit you tested, and your operating system;
- steps to reproduce, or a proof of concept.

Do not include real email content, bank data, passwords, tokens or keys in a report. Use invented data, as the app's sample-data mode does.

This is a volunteer project, so there is no guaranteed response time. You should get an acknowledgement within a week. Once a fix is released, the advisory is published, and you are credited unless you prefer not to be.

## Supported versions

Aide has no release yet. Only the latest commit on `main` is supported. Once releases exist, this section will say which ones receive security fixes.

## Scope

In scope:

- The code in this repository: the core service (`packages/core`), the Electron shell (`packages/shell`), the interface (`packages/ui`) and the shared API contract (`packages/shared`).
- Anything that lets another program, another user of the same computer, a web page, an email or an imported file read or change Aide's data, call its local API, or run code.
- Weaknesses in how the database is encrypted or how its key and other secrets are stored.
- Ways around the approval rules, for example text in an email that gets an action performed without the user's approval.
- The build and CI configuration in this repository.

Out of scope:

- Vulnerabilities in third-party dependencies that do not affect Aide in practice. Please report those upstream; do tell us if Aide is affected in a way that needs a change here.
- Attacks that need full control of the user's unlocked account or administrator access to the machine. Aide cannot protect data from malware running as the same user with the database unlocked.
- Problems in the user's mail provider, bank or model provider.
- Missing hardening with no demonstrated impact.

## Security model

This is a summary of section 13 of the [design spec](docs/specs/2026-12-10-aide-design.md). Some of these measures exist now; others belong to later stages and are marked as such.

| Risk | Mitigation | Status |
|---|---|---|
| Someone reads the disk | The database is encrypted (SQLCipher, through `better-sqlite3-multiple-ciphers`). Its 256-bit key is kept by the operating system's keychain through Electron `safeStorage`, or derived from a passphrase with Argon2id when no keychain is available. | Stage 0 |
| Another local program calls the API | The core's API listens on `127.0.0.1` only, on a random port, and every request must carry a secret token created at each launch. | Stage 0 |
| Mail passwords, OAuth tokens, model API keys | Stored like the database key, never in clear in the database or in config files. | Later stages, when those connections are built |
| A malicious email instructs the model | The model that reads incoming email has no tools. Tools that act never run directly from a model call that saw untrusted text; they create an item in an approval queue instead. | Stages 4 and 5 |
| A malicious statement file | Parsers only read data, are size-limited, and run in the core's utility process. | Stage 1 |
| Data sent to the model provider | Only the fields a task needs are sent; account and card numbers are masked first. A local model can be used so nothing leaves the machine. | Stage 4 |
| A rogue connector plugin | Plugins are opt-in packages the user installs. They receive a small connector API, not database access. | Stage 6 |
| Supply chain | A committed lockfile, dependency review on pull requests, and few dependencies in the core. | Stage 0 |
| Lost data | Daily encrypted backups and export to JSON and CSV. | Stage 5 |

Aide sends no telemetry and no analytics. The only outbound connections it will make are to the user's mail server, the model provider they choose, and any connector they enable; at this stage it makes none of these. Aide never moves money: there is no code path for payments, transfers or trades, and none is planned.
