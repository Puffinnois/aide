Two to four mutually exclusive options shown side by side.

Built on React Aria's `RadioGroup` (`components/ui/Segmented.tsx`), so arrow keys move the choice and the group has a label.

`panel-2` track, `radius-md`; segments are 28px, `small` at weight 600. The selected segment is raised on `panel` with a 1px `line-strong` ring, `shadow-card` and `text` colour. In the dark theme `panel` is darker than `panel-2`, so the ring is what marks the choice: without it the state rested on a faint tint.

You provide a label and the options. Use it for short labels (theme, language, the scope of a category change). For longer options with explanations use a choice group; for more than four, a select.
