A labelled action. Four looks: primary, default, ghost and active, in two sizes.

- **Primary** (`.btn.primary`): the one action a card recommends. At most one per card or row group.
- **Default** (`.btn`): every other action.
- **Ghost** (`.btn.ghost`): low-stakes or dismissive actions next to a stronger one.
- **Active** (`.btn.active`): a toggle that is currently on.
- **Small** (`.btn.small`): inside rows, alerts and the email recap.

You provide the label, an optional leading Lucide icon (14px), and the handler. The label is a verb phrase in sentence case that says what happens. Disabled buttons keep their label and drop to 45% opacity; say nearby why the action is unavailable if it is not obvious.
