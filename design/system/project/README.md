Aide is a personal secretary that runs on the user's own computer. It reads their email and bank transactions and shows only what needs them. The interface has one job: let someone see in ten seconds what needs attention, and act on it in one click. Build every screen for that reader.

## Voice

- Write as a competent assistant reporting to the person it works for. State the fact, then the consequence, then the action. "Aegis Insurance has not been paid this month. Usually €46.20 around this date. Nothing has gone out for 4 days."
- Address the user as "you". Aide does not say "I" in interface text; it only speaks in the first person inside the Ask Aide conversation.
- Sentence case everywhere, including buttons and headings. No exclamation marks, no emoji.
- Amounts and dates are exact and formatted for the user's language: `€1,560.18` in English, `1 560,18 €` in French. Dates near today are relative ("Tomorrow", "In 3 days"); others are short ("Dec 10").
- A button names what happens: "Remind me", "Mark as handled", "Dismiss". Never "OK" or "Submit".
- A decision Aide made says why, in words: "Newsletter · it has an unsubscribe header". A code is never shown alone, and a reason is never cut short.
- What did not happen is said too: "not downloaded", "so nothing was imported".
- Say plainly when something is sample data, not sent, or projected. "Suggested reply (not sent)". "Projected".
- Every string exists in English and French. French uses "vous".

## Colour

- Dark is the primary theme; light carries the same structure. Use tokens only, never a literal colour.
- Surfaces stack in this order: `bg` (window), `side` (sidebar), `panel` (cards), `panel-2` (anything nested in a card). Separate them with a `line` border, not with shadow.
- Text has three steps: `text` for what matters, `text-2` for explanation, `muted` for metadata. Nothing lighter than `muted` carries words.
- `accent` is the only brand hue and it is spent sparingly: the primary button, the active nav item, a selected row, the focus ring. One primary button per card. Text on an accent fill is `accent-ink`.
- No gradients anywhere. The brand tile and the Ask button are solid `accent`.
- State colours are reserved: `critical` for urgent, `warning` for needs-a-look, `good` for done or incoming money. Each appears with a word or an icon (pill label "Urgent", "Check"), never as colour alone, and never as decoration.
- `series` and `series-soft` belong to charts. Do not use them for controls; do not use `accent` for data.

## Type

- Two families. `display` (Space Grotesk) for the page title and headline amounts only: styles `display`, `figure`, `figure-sm`. `sans` (Inter) for everything else.
- The app bundles both fonts locally. It never loads a font from the network.
- Base size is 14.5px (`body`). Card titles use `card-heading`: small and quiet, because the card's content is the headline.
- Amounts in columns, tables and axis ticks use `font-variant-numeric: tabular-nums`. Headline figures keep proportional figures.
- Keep running text under about 62 characters per line.

## Tokens and literal sizes

Code uses the variables generated from `tokens.json`; the app's copy is `packages/ui/src/styles/tokens.css`, checked against this file by a test.

Must be a token:
- every colour (including the scrim and the avatar fills), radius, shadow, motion duration and easing;
- every text size, weight and line height, through a type style (`--type-*`) or a `size-*` token;
- spacing between and inside components, from the space scale (`space-1` … `space-9`, with half steps `space-1-5`, `space-2-5`, `space-3-5`);
- the component dimensions that recur: control heights (`size-control`, `size-control-sm`, `size-control-xs`, `size-touch`), the icon tile and avatar (`size-icon-tile`), the sidebar and content widths, chart text.

May stay a literal number, because a token would name nothing reusable:
- hairlines: borders, outlines, strokes, outline offsets and nudges of 1–3px;
- breakpoints (`760px`, `1020px`): CSS custom properties cannot be used in media queries;
- a dimension owned by one layout only: a grid's column widths, a scroll area's maximum height, a popover's or field's width, the size of one mark (check circle, switch, brand tile);
- odd optical values kept from the prototype inside one component (5, 7, 9, 11, 13px), until that component is redrawn.

A value used in a second component becomes a token.

## Layout

- Desktop: a `size-sidebar` (236px) sidebar and a content column capped at `size-content` (1180px) with `space-9` padding. Cards sit in a grid with `space-5` gaps.
- Each view opens with the summary (a sentence, or stat tiles), then what needs action, then detail. Tables come last.
- Cards use `radius-xl`, a `line` border and `shadow-card`. Do not nest a card in a card: nested blocks use `panel-2` or `accent-soft` with `radius-lg`.
- Below 1020px grids collapse to one column. Below 760px the sidebar becomes a bottom bar and the side gutter is `space-4`.
- A list with a reader: two columns side by side, the reader staying in view; below 1020px one screen at a time, with a back link above the reader and the focus returned to the row. Below 760px everything to press in it is `size-touch` (44px) high.
- Lists are rows separated by `line`, not boxes. A row is: leading mark, text that can shrink, trailing value or time.

## States and motion

- Hover is a `hover` wash. Selected is `accent-soft` with an inset 2px `accent` edge on rows.
- Focus is a solid 2px `accent` outline, offset 2px, on every interactive element.
- Handled or completed items stay visible at reduced emphasis; they do not vanish. An email marked as handled keeps its place, with the word "Handled", until the user leaves the Inbox.
- Undo beats a confirmation. A dialog asks first only when the core cannot put things back: removing an account or a mailbox, undoing an import. It says what is deleted, what stays, and how to get it back.
- Motion is short and functional: `motion-fast` (150ms) for hover, press, menus and toasts, `motion-panel` (300ms) for the assistant panel, a dialog and a view entering, both with `ease-out`. Honour `prefers-reduced-motion` by removing all of it.
- Overlays: a modal dialog, the command palette and the assistant panel sit on a `scrim`; popovers, menus and tooltips do not.

## What someone else wrote

An email, a file name, a sender's name: content from outside is shown as text and nothing else.

- Never markup, images or anything loaded from the sender. Paragraphs and line breaks are kept, long lines wrap.
- A link shows its text and the site it really opens, and opens in the system's browser, on a click. When the text names another site than the link opens, it gets a "Check" pill and a sentence, on `warning-soft`.
- It never sets the size of the interface: names truncate or wrap, and a toast shortens them.

## Charts

- One y-axis per chart. Two measures of different scale get two charts.
- Lines are 2px in `series`; a projection is the same line dashed. Gridlines use `grid`, the baseline and today marker use `axis`, tick labels use `muted`.
- Label only the points that explain the shape (rent leaving, salary arriving). Labels are `text-2`, never the series colour.
- Every chart has a hover readout and a legend when it shows more than one thing.
- A threshold the user set (the safety buffer) is a dotted `warning` line with a text label.

## Iconography

- Icons come from Lucide, drawn at 1.5–2px stroke in `currentColor`, sized 13–18px. Use an icon to speed up recognition of a row or button, always beside a word, except for close, delete and theme toggles, which carry an `aria-label`.
- The brand mark is a `radius-md` square in `accent` with a capital A in `accent-ink`. There is no other logo yet; set the name "Aide" in `sans` at weight 650.
- No emoji, no illustrations, no decorative glyphs.
