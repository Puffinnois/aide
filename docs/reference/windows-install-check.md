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
| Update log (task 8) | `%APPDATA%\Aide\updater.log`: each check, download and failure, emptied past 256 KiB. Failures are shown nowhere else |
| Updater cache | `%LOCALAPPDATA%\aide-updater`: the installer copies itself there (electron-builder's default), and downloaded updates wait in `pending\`. The uninstaller does not remove it (see step 10) |
| Update feed | GitHub releases of `Puffinnois/aide` (`resources\app-update.yml`, written at build time from `electron-builder.yml`) |
| Login item, when switched on | a value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` that starts `Aide.exe --hidden` |

The update check uses two **update-test builds**, 0.1.1 and 0.1.2, made only for it (spec §20, stage 2 plan task 8). They are the same code as Aide under an identity of their own, so they can never replace or read a real install, and their updater reads a feed on this computer, `http://127.0.0.1:8765/`, instead of GitHub. Only `packages/shell/scripts/update-test-build.mjs` makes such a build; `electron-builder.yml`, which every real build and the release workflow use, keeps the GitHub feed.

The owner's Metis project learned this the hard way: its first test builds changed the app id, the product name and the package name but kept `win.executableName`, from which electron-builder takes the install folder, the executable and the uninstaller, and they installed over the real Metis. Here the executable name changes with the rest and does not contain "Aide" (the real installer takes any chosen folder whose path holds that name as its own), and `packages/shell/scripts/check-installer-identity.mjs` fails the build on any shared value: first the two electron-builder configs, before building, then the built installers (the makensis defines in electron-builder's debug output, 7-Zip's listing of each installer and its `app-64.7z`, the `package.json` in each `app.asar`, which names the data folder, and each `app-update.yml`, which names the feed).

| What | Real Aide | Test builds |
|---|---|---|
| App id | `com.yhabie.aide` | `com.yhabie.aide-updatetest` |
| Install folder ("Only for me") | `%LOCALAPPDATA%\Programs\Aide` | `%LOCALAPPDATA%\Programs\UpdateTestBuild` |
| Executable | `Aide.exe` | `UpdateTestBuild.exe` |
| Uninstaller | `Uninstall Aide.exe` | `Uninstall UpdateTestBuild.exe` |
| Install and uninstall keys (HKCU) | `Software\<GUID from com.yhabie.aide>` and `...\Uninstall\<same GUID>` | `Software\<GUID from com.yhabie.aide-updatetest>` and `...\Uninstall\<same GUID>`; the job's log prints both GUIDs (`APP_GUID`) |
| Installer file | `Aide-Setup-<version>.exe` | `UpdateTestBuild-Setup-<version>.exe` |
| Shortcuts, Installed apps | Aide | Aide Update Test |
| Data folder | `%APPDATA%\Aide` | `%APPDATA%\Aide Update Test` |
| Default import folder | `%USERPROFILE%\Aide\Import` | `%USERPROFILE%\Aide Update Test\Import` |
| Updater cache | `%LOCALAPPDATA%\aide-updater` | `%LOCALAPPDATA%\aide-update-test-updater` |
| Update feed | GitHub releases of `Puffinnois/aide` | `http://127.0.0.1:8765/` (electron-updater's generic provider) |
| Versions (older, newer) | | 0.1.1, 0.1.2 |
| Where they come from (run, artifact) | | The **Update test builds** workflow (`.github/workflows/update-test-builds.yml`), artifact **Aide-UpdateTestBuild**, kept 7 days. Fill in the run id when it is run |

The table is what the configs and scripts produce; the job's log shows the same values read from the built installers. Shared on purpose, touching no file or key: the tray and window icon, the "Also watch Downloads" folder when the user switches it on in the test build (files there are read, never moved), and the login item's command line (`--hidden`; the `Run` value is named after the app, so it is separate too).

**Building them.** Run the workflow by hand (Actions > Update test builds > Run workflow) or push a throwaway branch `check/<name>`. It builds the real installer and both test builds from the same commit, checks each test build against the real one, runs the packaged self-test on the newer one, and uploads the artifact with two folders: `install` (`UpdateTestBuild-Setup-0.1.1.exe`) and `feed-newer` (`UpdateTestBuild-Setup-0.1.2.exe`, its blockmap and `latest.yml`). With `gh`:

```bash
gh run download <run id> -R Puffinnois/aide -n Aide-UpdateTestBuild -D C:\aide-test
```

On a Windows development machine the same builds come from `npm run dist:update-test -- 0.1.1` (from the repository root; it builds first), into `packages/shell/release/update-test/0.1.1`. `-- 0.1.1 --dir` builds only the unpacked app, on any platform. Then check one against the real installer with `node packages/shell/scripts/check-installer-identity.mjs --real-config packages/shell/electron-builder.yml --test-config packages/shell/release/update-test/electron-builder-0.1.1.json` (the workflow shows the full set of arguments).

**What the updater checks.** electron-updater downloads the installer named in `latest.yml` and compares its sha512 with the one there; a mismatch is a failed download (logged, retried later, never installed). The installer is not code-signed, so there is no publisher to check: electron-updater checks a publisher only when `app-update.yml` names one (`publisherName`), and electron-builder writes one only for a signed build. Nothing turns the check off (`win.verifyUpdateCodeSignature` is left at its default), so a future signed build would be checked against its publisher without a change here.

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
9. **Update between the two update-test builds** (never the real Aide). Python is needed for the local feed (`python -m http.server`).
   1. Get the artifact into `C:\aide-test`. Check that `install` holds `UpdateTestBuild-Setup-0.1.1.exe` and `feed-newer` holds `UpdateTestBuild-Setup-0.1.2.exe`, its `.blockmap` and `latest.yml`. Any `Aide-Setup-*.exe` in there is the real installer: stop.
   2. Run `install\UpdateTestBuild-Setup-0.1.1.exe`. "Only for me", no admin prompt. The folder page ends in `\Programs\UpdateTestBuild`; if it ends in `\Programs\Aide`, cancel. Untick **Run Aide Update Test** on the last page.
   3. Installed apps lists **Aide Update Test** 0.1.1, and **Aide** (if installed) still at its own version. Shortcuts **Aide Update Test** on the desktop and in the Start menu.
   4. In a terminal: `cd C:\aide-test\feed-newer`, then `python -m http.server 8765 --bind 127.0.0.1`. Leave it running.
   5. Open **Aide Update Test**. It starts like a first launch, into `%APPDATA%\Aide Update Test` (with `%USERPROFILE%\Aide Update Test\Import`), never `%APPDATA%\Aide`. Within a minute the terminal logs `GET /latest.yml`, then the 0.1.2 blockmap, a 404 for `UpdateTestBuild-Setup-0.1.1.exe.blockmap` (expected: with no old blockmap the updater downloads the whole installer), and `GET /UpdateTestBuild-Setup-0.1.2.exe`. Nothing shows while it downloads. Then the sidebar's foot shows the card "Aide 0.1.2 is ready", "Downloaded and checked. Installs when you restart; your data stays.", **Update and restart** and **What's new**. The tray menu has **Update and restart (Aide 0.1.2)**. `%APPDATA%\Aide Update Test\updater.log` records the check and the download.
   6. **What's new** opens the browser on the GitHub release page of v0.1.2 (which does not exist for a test build: a 404 page is expected).
   7. Quit from the tray (not Update and restart), and open it again: Installed apps still says 0.1.1 (nothing installs on quit), and the card comes back.
   8. Click **Update and restart**. The card becomes "Closing the importer and the database, then restarting…", the window closes, and the app opens again by itself, without the installer's pages. Installed apps says 0.1.2; no card shows. The data folder is the same.
   9. Stop the server (Ctrl+C) and reopen the app: no card and no error. `updater.log` records the failed check and the next try ("next try in 30 min").
   10. Optional: with the server running and an invented statement being imported from the test build's import folder, click **Update and restart**: the file ends in `Imported\`, not half imported.
10. **Uninstall.** Uninstall the test builds, then Aide, from Installed apps. Afterwards: the install folders, the shortcuts and the uninstall keys are gone; `%APPDATA%\Aide`, `%APPDATA%\Aide Update Test`, `%USERPROFILE%\Aide\Import` and `%USERPROFILE%\Aide Update Test` are still there. The updater caches `%LOCALAPPDATA%\aide-updater` and `%LOCALAPPDATA%\aide-update-test-updater` are also still there: electron-builder's uninstaller does not remove them (Metis removes its own with a custom uninstaller step; not done in Aide yet). Reinstalling Aide and opening it shows the data from before. Delete the test builds' data and import folders, their updater cache and `C:\aide-test` by hand.

## Results

Fill in one table per run: date, machine (Windows edition and build), installer version and where it came from (run id, release), who ran it and how (by hand, UI Automation, PowerShell reads).

### Run on 2026-12-11

Windows 11 Home, build 26300, x64. Update-test builds 0.1.1 and 0.1.2 from the **Update test builds** run 48870380931 (commit e17c89a); the artifact held only the two test installers. Run by the orchestrator session from WSL: PowerShell for installs and reads, the Claude desktop app's computer-use for the window. The real Aide was not installed; every step used the update-test identity.

**Harness pitfall found on this run.** The Claude desktop app is an MSIX package, and programs started from its session (PowerShell through WSL included) run inside its container: their writes to `%APPDATA%`, part of `%LOCALAPPDATA%` and `HKCU` go to `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\...` and a private registry hive, and the same session reads the merged view. The first launch was started that way, so its data folder was the virtualised one; after **Update and restart** the installer started the app outside the container, on the real (empty) `%APPDATA%\Aide Update Test`, and the data looked lost. Steps 7 to 9 were then repeated with the app started from the Start menu (outside the container), and the data survived. Start the app under test from the Start menu, and read `Installed apps` from Settings, not from a session-started PowerShell.

| Step | Result |
|---|---|
| 0 | No Aide or Aide Update Test installed; none of their folders existed. `vcruntime140.dll` and `vcruntime140_1.dll` present. Python 3.11 present. |
| 1 | Not run: the installers came through `gh`, so they carried no Mark of the Web. |
| 2 | Pass. `UpdateTestBuild-Setup-0.1.1.exe /S /currentuser` from a non-elevated session: exit 0, no elevation, installed to `%LOCALAPPDATA%\Programs\UpdateTestBuild`; nothing in `Programs\Aide`. The install pages themselves were not looked at (silent install). |
| 3 | Pass. Start menu and desktop (OneDrive `Bureau`) shortcuts **Aide Update Test**; uninstall entry under HKCU only (none under HKLM), `DisplayIcon` and `UninstallString` in the install folder. |
| 4 | Pass. First launch on the first-launch empty state, no passphrase window; `keystore.json` kind `safeStorage`; `aide.db` does not start with `SQLite format 3`. Nothing created under `%APPDATA%\Aide` or `%USERPROFILE%\Aide`. |
| 5 | Partly. The tray icon is present; closing the window leaves the app running; a second launch brings the same window back. The tray menu could not be opened (the session may only left-click the Windows shell): its items and **Quit** are left to the owner. |
| 6 | Not run: needs the tray menu and a sign-out. The `Run` value was absent before (start at login off for this build). |
| 7 | Pass. An invented statement dropped in `%USERPROFILE%\Aide Update Test\Import` moved to `Imported\` within seconds, and Money shows **Current account** with the no-balance prompt. |
| 8 | Pass. Reinstalling 0.1.1 over 0.1.2 (the installer closed the app) and starting it from the Start menu shows the same account. |
| 9 | Pass. Within seconds of launch the feed served `latest.yml`, the 0.1.2 blockmap, a 404 for the 0.1.1 blockmap (expected) and the full 0.1.2 installer; `updater.log` records the check, the full download and "New version 0.1.2 has been downloaded". Nothing showed while it downloaded; then the card "Aide 0.1.2 is ready" (text as designed). 0.1.1 stayed installed until the click. **Update and restart** showed "Closing the importer and the database, then restarting…", the app restarted by itself on 0.1.2 (`UpdateTestBuild.exe` file version 0.1.2), no card, the account still there. Not checked: Quit from the tray before installing (9.7), the feed stopped afterwards (9.9), an import during the update (9.10), **What's new** (9.6). |
| 10 | Left to the owner (see below): an uninstall started from the session would act on the virtualised registry. |

Not checked: SmartScreen; the tray menu, Quit and start at login; uninstalling; the install pages. To finish by hand: open the tray menu (Open Aide, Status, Start at login, Update and restart when ready, Quit); tick Start at login, sign out and in; uninstall **Aide Update Test** from Settings > Apps > Installed apps and check that `%APPDATA%\Aide Update Test` and `%USERPROFILE%\Aide Update Test` remain. Then delete by hand: `%APPDATA%\Aide Update Test`, `%USERPROFILE%\Aide Update Test`, `%LOCALAPPDATA%\aide-update-test-updater`, `C:\aide-test`, and the virtualised copies `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Aide Update Test` and `...\LocalCache\Local\aide-update-test-updater`.

### Run on 2026-12-12

Same machine and update-test builds as the run of 2026-12-11. Run by the owner by hand, the app started from the Start menu, to finish the steps that run left.

| Step | Result |
|---|---|
| 5 | Pass. The tray menu shows its items; **Open Aide** brings the window back; **Quit** closes the app. |
| 6 | Pass. Start at login ticked, signed out and in: Aide started in the tray. Unticked afterwards. |
| 10 | Pass. **Aide Update Test** uninstalled from Settings > Apps > Installed apps; its data and import folders were still there afterwards. The test builds' leftover folders (data, import, updater cache, `C:\aide-test` and the virtualised copies) were then deleted by hand. |

Still not checked: SmartScreen; the install pages; in step 9, **What's new** (9.6), Quit before installing (9.7), the feed stopped afterwards (9.9) and an import during the update (9.10).

### Run on 2026-12-20

Same machine. The real Aide, from the published releases: `Aide-Setup-0.1.0.exe` downloaded in Chrome from the v0.1.0 release page (sha256 beginning `3d4b44da`, as the page lists), then the update to v0.1.1 from GitHub. Run by the orchestrator session with the owner's go-ahead: the installer started by a double-click in File Explorer and its pages clicked through the Claude desktop app's computer-use, so the installer and the app ran outside the session's container; PowerShell for reads only. 0.1.0 does not hold the changes made after stage 2 (they are in 0.1.1).

| Step | Result |
|---|---|
| 0 | No Aide installed; `%APPDATA%\Aide`, `%USERPROFILE%\Aide`, `%LOCALAPPDATA%\Programs\Aide` and `%LOCALAPPDATA%\aide-updater` absent, also in the Claude package's `LocalCache`. Both `vcruntime140` DLLs present. An uninstall entry and Start menu and desktop shortcuts for **Aide Update Test** 0.1.1 are still visible from the session; not touched. |
| 1 | SmartScreen did not show: the installer opened straight away, though it was downloaded in a browser. No `Zone.Identifier` stream could be read on the file from the session. Still not seen as a new user would see it. |
| 2 | Pass. The install-mode page offers **Only for me (habie)**, selected; no administrator prompt; the folder page reads `C:\Users\habie\AppData\Local\Programs\Aide`; the last page has **Run Aide** ticked. |
| 3 | Pass. Start menu and desktop shortcuts **Aide**; uninstall entry under HKCU at 0.1.0, `UninstallString` in the install folder. |
| 4 | Pass. First-launch empty state, no passphrase window; data in the real `%APPDATA%\Aide` (nothing in the Claude package's `LocalCache`); `keystore.json` kind `safeStorage`; `aide.db` does not start with `SQLite format 3`. `updater.log`: a check against GitHub, "latest version: 0.1.0". |
| 7 | Pass. `%USERPROFILE%\Aide\Import` existed after the first launch; the invented `statement.csv` copied into it moved to `Import\Imported\` within seconds, and Today and Money show one account. |
| 9 (real feed) | Pass, with one thing unexplained. v0.1.1 was published while 0.1.0 was running. Aide checks at launch and every four hours and the session cannot open the tray menu, so the session stopped Aide's processes by process id (not a clean quit) and opened it again from the Start menu. At launch: "Found version 0.1.1", a differential download (87 changed blocks, 1.8 MB of 121 MB), "New version 0.1.1 has been downloaded". Nineteen seconds later the log reads "Install on explicit quitAndInstall", the installer ran silently and Aide reopened by itself at 0.1.1. The session did not click **Update and restart**. The code reaches `quitAndInstall` only from the card's button and the tray item; whether the owner clicked is to be confirmed. Afterwards: Installed version and `Aide.exe` at 0.1.1, the next check says "latest version: 0.1.1", no card, the same account in Today, `keystore.json` unchanged in kind, and `aide.db` last written at the moment the install began (the core closed it first). |

Not checked on this run: the card itself (it was not captured before the install), **What's new**, quitting from the tray before installing, the tray menu, start at login, and uninstalling the real Aide with the new cleanup of `%LOCALAPPDATA%\aide-updater` (0.1.1). Left in place: Aide 0.1.1 installed, with the invented account (delete it from Accounts), `Import\Imported\statement.csv`, and `Downloads\Aide-Setup-0.1.0.exe`.
