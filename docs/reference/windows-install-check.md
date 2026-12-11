# Windows install and update check

How the Windows installer, the installed app, an update and the uninstaller are checked on a real Windows machine (stage 2 plan, task 10; spec §12.1 and the stage 0 items §19 left unverified). It is modelled on the same check in the owner's Metis project. The results tables at the end are empty until it is run.

Ground rules, from the stage 2 plan:

- Installer and app actions only: install, open, click, uninstall. **No tests, no scripts that delete anything**, and nothing outside the app's own folders listed below. The packaged self-test is CI's job (the `package-windows` job in `.github/workflows/ci.yml`), not this machine's.
- Run only with the owner's go-ahead.
- The installer and its updates are not code-signed (spec §18).

## What is installed where

| What | Real Aide |
|---|---|
| App id | `com.yhabie.aide` |
| Install folder ("Only for me") | `%LOCALAPPDATA%\Programs\Aide` |
| Executable | `Aide.exe` |
| Uninstaller | `Uninstall Aide.exe` |
| Uninstall key | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<GUID from the app id>` |
| Shortcuts, Installed apps | Aide |
| Data folder (kept on uninstall) | `%APPDATA%\Aide`: `aide.db` (encrypted), `keystore.json` (the key, sealed by Windows through Electron's safeStorage), `port.json`, `window-state.json`, Electron's own files |
| Default import folder (kept on uninstall) | `%USERPROFILE%\Aide\Import`, with `Imported\` and `Failed\` inside |
| Updater cache (from task 8 on) | `%LOCALAPPDATA%\aide-updater` |
| Login item, when switched on | a value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` that starts `Aide.exe --hidden` |

The update check needs two test-identity builds with their own app id, install folder, executable, product name, data folder and updater cache, so they can never replace or read a real install (spec §20, stage 2 plan task 8). Task 8 defines them and the command that builds them; fill in this table from its output before step 9:

| What | Test builds |
|---|---|
| App id | |
| Install folder | |
| Executable | |
| Uninstaller | |
| Uninstall key | |
| Shortcuts, Installed apps | |
| Data folder | |
| Updater cache | |
| Versions (older, newer) | |
| Where they come from (run, artifact) | |

## Getting the installer

From a pull request's CI run: the artifact **Aide-Setup-windows** (kept 7 days) holds `Aide-Setup-<version>.exe`, its blockmap and `latest.yml`. From a release run: the draft release's assets, the same three files. With `gh` (no Mark of the Web, so SmartScreen will not show):

```bash
gh run download <run id> -R Puffinnois/aide -n Aide-Setup-windows -D C:\aide-test
```

To see SmartScreen as a user does, download the installer from the release page in a browser instead.

## The checklist

0. **Before anything.** Record: whether Aide is already installed (Installed apps); whether `%APPDATA%\Aide` and `%USERPROFILE%\Aide` exist (if they do, copy them somewhere outside `%APPDATA%` first); whether `C:\Windows\System32\vcruntime140.dll` and `vcruntime140_1.dll` exist. The Argon2 module (`@node-rs/argon2`, loaded by the core at every start) links to that Visual C++ runtime, which Windows does not always include and the installer does not carry; the SQLite module does not need it.
1. **SmartScreen.** Open the browser-downloaded `Aide-Setup-<version>.exe`. It reads "Windows protected your PC". **More info** shows "Unknown publisher"; **Run anyway** starts the installer. Cancel here if the install itself uses the `gh` copy.
2. **Install without admin rights.** The install-mode page offers **Only for me (your user name)**, selected. Keep it and click Next: no administrator (UAC) prompt appears. The folder page ends in `\Programs\Aide`. On the last page, leave **Run Aide** ticked and click Finish.
3. **Shortcuts and registration.** A Start menu entry and a desktop shortcut **Aide**, both with the Aide icon. Installed apps lists **Aide** at the installer's version. The uninstall key above exists under `HKCU` (not `HKLM`), with `DisplayVersion`, `DisplayIcon` and `UninstallString` in the install folder.
4. **First launch.** The window opens on the first-launch empty state (no account yet, with sample data offered as a choice), and no passphrase window appears: the OS keychain path is used. `%APPDATA%\Aide` holds `aide.db` and `keystore.json`, whose `kind` is `safeStorage`. The first bytes of `aide.db` are not `SQLite format 3` (open it in a hex viewer, or check that a SQLite browser cannot read it).
5. **Tray.** An Aide icon in the notification area (it may be in the overflow). Its menu: Open Aide, "Status: Running", Start at login, Quit Aide. Closing the window leaves Aide in the tray; **Open Aide** brings the window back; a second launch from the Start menu shows the same window instead of a second copy. **Quit Aide** closes it: no `Aide.exe` remains in Task Manager after a few seconds.
6. **Start at login.** Tick **Start at login** in the tray menu. The `Run` value above appears. Sign out and in: Aide starts in the tray without opening its window. Untick it: the value is gone.
7. **Watched folder.** `%USERPROFILE%\Aide\Import` exists after the first launch. Copy an invented statement into it (for example `packages/shell/self-test/statement.csv` from the repository, all names and amounts made up). Within a few seconds the file moves to `Import\Imported\`, and Money shows one account with its five transactions. Settings shows the import folder and opens it with "Open the folder". Delete the invented account afterwards (Accounts, Delete), since this is the owner's real install.
8. **Restart keeps the data.** Quit from the tray and open Aide from the Start menu: the same account and transactions, no passphrase window.
9. **Update between two test-identity versions** (after task 8; with the test builds in the table above, never the real Aide). Install the older test build: it goes to its own folder, with its own shortcuts and data folder, and the real Aide is unchanged. Open it. Within a minute the update indicator says an update is ready. Quit without choosing "Update and restart" and open it again: still the older version (nothing installs on quit). Choose **Update and restart**: the app closes, the installer runs, and the app reopens at the newer version with its data. With the feed stopped (or offline), open it again: no error is shown.
10. **Uninstall.** Uninstall the test builds, then Aide, from Installed apps. Afterwards: the install folders, the shortcuts, the uninstall keys and the updater caches are gone; `%APPDATA%\Aide`, the test builds' data folder and `%USERPROFILE%\Aide\Import` are still there. Reinstalling Aide and opening it shows the data from before. Delete the test builds' data folder and `C:\aide-test` by hand.

## Results

Fill in one table per run: date, machine (Windows edition and build), installer version and where it came from (run id, release), who ran it and how (by hand, UI Automation, PowerShell reads).

### Run on (date)

| Step | Result |
|---|---|
| 0 | |
| 1 | |
| 2 | |
| 3 | |
| 4 | |
| 5 | |
| 6 | |
| 7 | |
| 8 | |
| 9 | |
| 10 | |

Not checked:
