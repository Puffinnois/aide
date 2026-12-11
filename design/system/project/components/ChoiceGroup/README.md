A radio group of cards, each option with a line of explanation.

Built on React Aria's `RadioGroup` (`components/ui/ChoiceGroup.tsx`). Used for the import's questions (which account, which currency, which date order) and the first-launch choices.

- Each option is a framed row: radio mark, a `body-strong` label, an optional `text-2` detail, an optional aside on the right. Selected is an `accent` border on `accent-soft` and a filled mark, so it does not rely on colour alone.
- Layouts: `row` (options wrap side by side, full width each below 760px) and `column`. An option can reveal extra fields under it when selected.

You provide the legend (a question), the options and the value.
