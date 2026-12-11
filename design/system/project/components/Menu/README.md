A short list of actions on one thing, opened from a button.

Built on React Aria's `MenuTrigger`, `Menu` and `Popover` (`components/ui/Menu.tsx`). The trigger is an icon button with an `aria-label` that names the thing ("Actions for Visa ••• 4510"); arrow keys move, typing jumps, Escape closes and returns focus.

- `panel-2` ground, `line` border, `radius-lg`, `shadow-overlay`, no scrim. Items are `small` in `text`, 34px tall, with an optional 15px Lucide icon in `muted`.
- The focused item has the `hover` wash (and a 2px `accent` ring when focus came from the keyboard).
- A destructive item is `critical` and ends with "…" when a confirmation follows. Separate it from the others with a separator.

You provide the items (label, icon, handler). Put the most common action first.
