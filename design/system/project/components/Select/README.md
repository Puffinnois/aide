Pick one value from a list: a select for a short fixed list, a combo box when the list is long or can grow.

Built on React Aria's `Select` and `ComboBox` (`components/ui/Select.tsx`, `ComboBox.tsx`), with the listbox in a `Popover`.

- **Select**: a `size-control` button showing the current value and a chevron, with a visible or visually hidden label. Use it for a handful of fixed options (account filter, forecast horizon, display currency).
- **Combo box**: a text input that filters the list as the user types; it can offer to create the typed value. Use it for categories and merchants.
- Options are `small`, 34px tall. The selected option is `accent-soft` with the inset 2px `accent` edge; the focused one has the `hover` wash. An option may carry a `muted` hint on the right.
- The input's focus is its `accent` border plus the 2px ring. An empty result says so in one `muted` line.

You provide the label, the options and the current value. Every select has a label, visible or not.
