Ctrl/Cmd K: go anywhere and run any action from the keyboard.

`components/CommandPalette.tsx`, a React Aria `Dialog` with a `SearchField` and a `ListBox` in sections (Actions, Go to, Preferences). It opens with Ctrl/Cmd K from anywhere and from the "Search or act" button at the foot of the sidebar (a floating icon button below 760px).

- 640px wide on a `scrim`, `panel` ground, `radius-2xl`. The search field uses the `large` text style. Section titles are `overline`.
- The focused item is `accent-soft` with the inset 2px `accent` edge and an `accent` icon, and shows its key hint. Items may carry a `muted` hint (the view they belong to) that truncates first.
- An empty result says what to try. The key legend at the foot is hidden below 760px.

You provide the commands: label, icon, section, keywords for matching, and the handler. Commands act, they do not only navigate: import a file, add a balance, switch theme or language.
