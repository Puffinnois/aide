The grey shape of what is loading, in place of a spinner.

`components/ui/Skeleton.tsx`: `Skeleton` with a shape (`text`, `figure`, `block`) and a width, inside a `SkeletonGroup` that carries `aria-busy` and a label for screen readers.

- `panel-2` fill: text lines are 12px pills, figures 26px with `radius-md`, blocks (a chart) with `radius-lg`. No shimmer animation.
- Draw the shapes of the real content at its real size, so nothing jumps when the data arrives. The first-launch page reuses the same shapes to show what will appear after an import.

You provide the shapes. Show a skeleton only for content the user is waiting for; a refresh in the background keeps the old content and dims it (`.is-stale`).
