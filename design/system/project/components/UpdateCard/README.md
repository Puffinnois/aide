Tells the user a new version is downloaded, verified and waiting for them.

`components/UpdateCard.tsx`, at the foot of the sidebar (and above the view below 760px). It is the only part of the updater the user sees: checks, downloads and failures are never shown. It enters with `motion-panel`.

- `panel` ground, `line` border, `radius-lg`. A small `accent` dot, the title in `small` weight 600, one `caption` sentence, a full-width primary "Update and restart", and a ghost link to the release notes.
- Nothing installs until the user presses the button; never on quit. After pressing it, the card becomes one line ("Closing the importer and the database, then restarting…") with `role="status"`.

You provide the version and the notes link.
