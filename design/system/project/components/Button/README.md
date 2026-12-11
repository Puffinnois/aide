A labelled action. Five looks: primary, default, ghost, danger and active, in two sizes.

Built on React Aria's `Button` (`components/ui/Button.tsx`: `variant` primary, secondary, ghost or danger; `size` medium or small; `icon` for icon-only).

- **Primary** (`.btn.primary`): the one action a card recommends. At most one per card or row group.
- **Default** (`.btn`): every other action. `panel-2` ground with a `line-strong` border, so its edge reads at 3:1.
- **Ghost** (`.btn.ghost`): low-stakes or dismissive actions next to a stronger one.
- **Danger** (`.btn.danger`): the destructive button of a confirmation dialog, outlined in `critical`. Nowhere else.
- **Active** (`.btn.active`): a toggle that is currently on.
- **Sizes**: medium is `size-control` (36px) tall, small (`.btn.small`) is `size-control-sm` (30px), for rows, alerts, toasts and tables. Labels are `small` at weight 600 (the stage 2 screens replaced the prototype's 550). Icon-only buttons (`.btn.icon`) are square and carry an `aria-label`.

You provide the label, an optional leading Lucide icon (14px), and the handler. The label is a verb phrase in sentence case that says what happens. Disabled buttons keep their label and drop to 45% opacity; say nearby why the action is unavailable if it is not obvious.
