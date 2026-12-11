Rows of records with the same columns: transactions, recurring payments, an import's preview.

Built on React Aria's `Table` (`components/ui/Table.tsx`: `Table`, `Column`, `Row`, `Cell`), so rows are reachable with the arrow keys and announced with their column names.

- Headers are `overline`: uppercase, `muted`, tracked. Cells are `small` in `text-2`; the payee and amounts are `text`.
- Amounts are right-aligned (`align="end"`) with tabular figures. Money in is `good` and starts with "+", so the sign carries the meaning without the colour.
- Hover is the `hover` wash; selected is `accent-soft` with the inset 2px `accent` edge on the first cell; a row an alert points at is `critical-soft` with a "Flagged" pill.
- Keyboard focus on a row or cell is an inset 2px `accent` ring.
- In a scroll box the header row sticks, on `panel`. Below 760px the transactions become a list of rows instead of a table.
- The table scrolls sideways inside its card rather than squeezing columns; long descriptions truncate with an ellipsis and keep the full text in the row's accessible name.

You provide the columns, the rows and a label for the table. Put the table last in a view (after the summary and what needs action).
