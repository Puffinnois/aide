A short explanation of a control or figure, shown on hover and on keyboard focus.

Built on React Aria's `TooltipTrigger` and `Tooltip` (`components/ui/Tooltip.tsx`): it opens after a short delay on hover, at once on keyboard focus, and closes with Escape.

`panel-2` ground, `line-strong` border, `radius-lg`, `caption` text, at most 280px wide, with a small arrow towards the trigger. No scrim.

You provide one sentence. A tooltip adds detail; it never holds the only copy of something the user needs, and never holds an action. Icon-only buttons still carry an `aria-label`.
