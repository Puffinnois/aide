A modal question that needs an answer before anything happens, and the one confirmation Aide asks for.

Built on React Aria's `Modal` and `Dialog` (`components/ui/Dialog.tsx`): focus moves into the dialog and back when it closes, Escape and a click on the `scrim` close it, and the rest of the window is inert.

- `panel` ground, `line` border, `radius-2xl`, `shadow-overlay`, on a full-window `scrim`. Title in `title`, one sentence of description in `text-2`, the content, then the actions right-aligned with the safe choice first.
- Sizes: medium (560px) for a short form, large (620px) for a few choices with explanations, wide (980px) for a table (the import's column check). All are capped at the window width.
- It opens with `motion-panel` (a short lift and fade) and has no motion under reduced motion.

**Confirmation (`role="alertdialog"`)**: only for removing an account, the one action the core cannot undo (it asks for an explicit flag). The destructive button uses the `danger` look and stays disabled until the user ticks a checkbox that says what will be lost. Everything else applies at once and offers Undo in a toast instead of asking first.

You provide the title, the description, the content and the actions. A dialog never opens on its own: it answers something the user started.
