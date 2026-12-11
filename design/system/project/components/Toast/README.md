What just changed, with Undo: Aide's answer to confirmation dialogs.

Built on React Aria's toast region (`components/ui/Toast.tsx`, queue in `toastStore.ts`; any module calls `showToast({ message, undo })`).

- Bottom centre, above the Ask button (and above the bottom bar below 760px). `panel-2` ground, `line-strong` border, `radius-lg`, `shadow-overlay`, `small` text. At most three at once, newest at the bottom.
- It stays 8 seconds, long enough to read and reach Undo from the keyboard (WCAG asks for at least 5). Hovering or focusing it pauses the timer. F6 moves focus to the region.
- Undo is a small default button; Close is a small ghost icon button with an `aria-label`.

You provide the sentence (what is now true, in the past or present tense: "Monoprix is now Groceries.") and, where the core can take it back, the undo function. Do not state a count you cannot guarantee. A toast never carries an error that needs action: that is an alert or a field error.
