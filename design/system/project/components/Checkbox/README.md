Checkbox for a statement the user agrees to or an option in a form; switch for a setting that applies at once.

Built on React Aria's `Checkbox` and `Switch` (`components/ui/Checkbox.tsx`, `Switch.tsx`); the label is part of the hit area.

- Checkbox: 18px box, `line-strong` border; checked is an `accent` fill with a check mark in `accent-ink`.
- Switch: 36 by 20px track; on is an `accent` track with the thumb moved right in `accent-ink`. The thumb's position, not only its colour, shows the state.
- Keyboard focus rings the box or track in 2px `accent`. Disabled drops to 45% opacity.

You provide the label, in the affirmative ("Also watch Downloads"). A switch applies immediately; a checkbox waits for the form's button.
