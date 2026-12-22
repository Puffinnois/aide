#!/usr/bin/env python3
"""Writes the Aide design system files under project/. Run, then publish project/ to the Design System artifact."""
import json, os, datetime, textwrap

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "project")

def w(path, text):
    p = os.path.join(ROOT, path)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(text.lstrip("\n"))

def c(name, dark, light, usage):
    return {"name": name, "value": {"dark": dark, "light": light}, "usage": usage}

tokens = {
  "name": "Aide", "version": 1,
  "color": {
    "themes": [{"id": "dark", "name": "Dark"}, {"id": "light", "name": "Light"}],
    "tokens": [
      c("bg", "#0a0a0b", "#f6f6f3", "Window background behind everything."),
      c("side", "#0f0f11", "#f0efeb", "Sidebar background."),
      c("panel", "#151517", "#ffffff", "Cards, tiles, the assistant panel. The default raised surface."),
      c("panel-2", "#1c1c1f", "#f6f6f3", "Surfaces nested inside a panel: secondary buttons, tooltips, the composer, assistant replies."),
      c("hover", "rgba(255,255,255,0.045)", "rgba(11,11,11,0.04)", "Hover wash on rows and ghost controls; neutral icon tiles and count badges."),
      c("line", "rgba(255,255,255,0.08)", "rgba(11,11,11,0.09)", "Hairline borders and row dividers. Decorative: never the only thing separating a control from its ground."),
      c("line-strong", "rgba(255,255,255,0.22)", "rgba(11,11,11,0.3)", "Borders that carry meaning: input outlines, unchecked check circles, the chart crosshair. 3:1 on panel and bg."),
      c("text", "#f0efec", "#0b0b0b", "Primary text and figures on bg, side, panel and panel-2."),
      c("text-2", "#c3c2b7", "#52514e", "Secondary text on bg, side, panel and panel-2: descriptions, lede, table cells."),
      c("muted", "#8b8983", "#6f6d67", "Captions, timestamps, axis ticks on bg, side, panel and panel-2. Lowest text step: 4.5:1 on each."),
      c("accent", "#8f8cf9", "#5a50d6", "The one brand hue. Primary buttons, the active nav icon, selected states, links on hover, focus rings."),
      c("accent-ink", "#0d0d12", "#ffffff", "Text and icons on an accent fill."),
      c("accent-soft", "rgba(143,140,249,0.14)", "rgba(90,80,214,0.1)", "Tinted ground for selected rows, active chips and the recap block. Text on it is text or accent."),
      c("critical", "#e66767", "#c22f2f", "Urgent state: text, icon and pill label. Always with a word or icon, never colour alone."),
      c("critical-soft", "rgba(208,59,59,0.14)", "rgba(208,59,59,0.09)", "Ground for critical pills, icon tiles and flagged table rows."),
      c("warning", "#fab219", "#8f6200", "Needs-a-look state: text, icon, pill label, the safety-buffer line on charts."),
      c("warning-soft", "rgba(250,178,25,0.12)", "rgba(250,178,25,0.16)", "Ground for warning pills and icon tiles."),
      c("good", "#0ca30c", "#007800", "Done and positive state: completed notes, income amounts, the live indicator."),
      c("series", "#3987e5", "#2a78d6", "Chart series 1 and committed-spend bars. Data only: never a button or link."),
      c("series-soft", "#184f95", "#86b6ef", "Second step of the series hue: day-to-day spend segments, area fill under a line."),
      c("grid", "#2c2c2a", "#e1e0d9", "Chart gridlines."),
      c("axis", "#383835", "#c3c2b7", "Chart baseline, the zero line and the today marker."),
      c("scrim", "rgba(0,0,0,0.5)", "rgba(11,11,11,0.32)", "Wash behind a modal dialog, the command palette and the assistant panel. Never behind a popover, menu or tooltip."),
    ],
  },
  "type": {
    "fonts": [],
    "families": {
      "sans": "\"Inter Variable\", Inter, system-ui, -apple-system, \"Segoe UI\", sans-serif",
      "display": "\"Space Grotesk Variable\", \"Space Grotesk\", \"Inter Variable\", Inter, system-ui, sans-serif",
    },
    "groups": [
      {"name": "Display", "family": "display", "styles": [
        {"name": "display", "fontSize": "34px", "lineHeight": 1.15, "fontWeight": 600, "letterSpacing": "-0.03em", "sample": "Good afternoon.", "usage": "One page title per view."},
        {"name": "figure", "fontSize": "38px", "lineHeight": 1.15, "fontWeight": 600, "letterSpacing": "-0.03em", "sample": "€1,560.18", "usage": "The single headline amount on a card."},
        {"name": "figure-sm", "fontSize": "25px", "lineHeight": 1.2, "fontWeight": 600, "letterSpacing": "-0.025em", "sample": "€2,466", "usage": "Stat tile values."},
      ]},
      {"name": "Text", "family": "sans", "styles": [
        {"name": "title", "fontSize": "17px", "lineHeight": 1.35, "fontWeight": 600, "letterSpacing": "-0.01em", "sample": "Two documents missing for your tax return", "usage": "Email subject in the reader, dialog titles."},
        {"name": "large", "fontSize": "16px", "lineHeight": 1.4, "fontWeight": 400, "sample": "Search or type a command", "usage": "The command palette's search field, the brand name (at 650) and the value in a chart's hover readout (at 600)."},
        {"name": "lede", "fontSize": "15.5px", "lineHeight": 1.5, "fontWeight": 400, "sample": "4 money issues and 8 important emails need your attention.", "usage": "The sentence under a page title, in text-2."},
        {"name": "body", "fontSize": "14.5px", "lineHeight": 1.5, "fontWeight": 400, "sample": "Usually €46.20 around this date for the last 6 months.", "usage": "Default text."},
        {"name": "body-strong", "fontSize": "14.5px", "lineHeight": 1.5, "fontWeight": 600, "sample": "Aegis Insurance has not been paid this month", "usage": "Row titles, sender names, alert titles."},
        {"name": "small", "fontSize": "13.5px", "lineHeight": 1.5, "fontWeight": 400, "sample": "Charged €15.99 instead of the usual €13.49.", "usage": "Supporting text inside rows, tables, button labels at weight 550."},
        {"name": "caption", "fontSize": "12.5px", "lineHeight": 1.45, "fontWeight": 400, "sample": "Lowest in the next 30 days", "usage": "Stat labels, timestamps, footnotes, in muted."},
        {"name": "overline", "fontSize": "11.5px", "lineHeight": 1.4, "fontWeight": 650, "letterSpacing": "0.06em", "sample": "RECAP", "usage": "Uppercase section labels inside a block. Set text-transform: uppercase."},
        {"name": "card-heading", "fontSize": "13px", "lineHeight": 1.4, "fontWeight": 600, "letterSpacing": "0.01em", "sample": "Needs your attention", "usage": "Card titles, in text-2. Quiet on purpose: the content is the headline."},
      ]},
    ],
  },
  "spacing": {"tokens": [
    {"name": "space-1", "value": "4px", "usage": "Icon-to-count gaps, pill inner padding."},
    {"name": "space-2", "value": "8px", "usage": "Gap between buttons in a row, chip gaps."},
    {"name": "space-3", "value": "12px", "usage": "Row padding, gap between an icon tile and its text."},
    {"name": "space-4", "value": "16px", "usage": "Phone side gutter, compact card padding."},
    {"name": "space-5", "value": "18px", "usage": "Gap between cards and between grid columns; card vertical padding."},
    {"name": "space-6", "value": "20px", "usage": "Card horizontal padding."},
    {"name": "space-1-5", "value": "6px", "usage": "Half step: icon-to-label gaps in buttons and chips, menu padding, small vertical nudges under a heading."},
    {"name": "space-2-5", "value": "10px", "usage": "Half step: table cell padding, small-button side padding, the gap between stacked skeleton lines."},
    {"name": "space-3-5", "value": "14px", "usage": "Half step: button side padding, alert and dialog block spacing, the tile grid gap."},
    {"name": "space-7", "value": "24px", "usage": "Gap above the floating Ask button and the toast region; tall section padding."},
    {"name": "space-8", "value": "28px", "usage": "Padding of the first-launch cards."},
    {"name": "space-9", "value": "36px", "usage": "Page padding on desktop."},
  ]},
  "size": {"tokens": [
    {"name": "size-control", "value": "36px", "usage": "Height of a button, input, search field and select trigger; width of an icon-only button."},
    {"name": "size-control-sm", "value": "30px", "usage": "Height of a small button (rows, alerts, toasts, table actions); width of a small icon-only button."},
    {"name": "size-control-xs", "value": "24px", "usage": "Height of a text action set inline in a sentence or a table cell."},
    {"name": "size-touch", "value": "44px", "usage": "Height of anything to press at phone width: a finger's width. The Inbox uses it below 760px."},
    {"name": "size-icon-tile", "value": "34px", "usage": "The square icon tile in front of an alert, and a sender avatar."},
    {"name": "size-sidebar", "value": "236px", "usage": "Width of the desktop sidebar."},
    {"name": "size-content", "value": "1180px", "usage": "Maximum width of a view's content column."},
    {"name": "size-content-narrow", "value": "760px", "usage": "Maximum width of a single-column view (Reminders, Settings)."},
    {"name": "size-chart-text", "value": "11px", "usage": "Axis tick labels in a chart, and nav labels in the phone bottom bar. Smaller than any text style: only for short labels next to a graphic."},
    {"name": "size-display-narrow", "value": "27px", "usage": "The page title (display style) below 760px."},
    {"name": "size-figure-narrow", "value": "30px", "usage": "A headline amount (figure style) below 760px."},
    {"name": "size-figure-sm-narrow", "value": "22px", "usage": "A stat tile value (figure-sm style) below 760px."},
  ]},
  "radius": {"tokens": [
    {"name": "radius-sm", "value": "8px", "usage": "Small buttons, icon buttons, focus outlines."},
    {"name": "radius-md", "value": "10px", "usage": "Buttons, nav items, icon tiles, inputs."},
    {"name": "radius-lg", "value": "12px", "usage": "List rows, tooltips, nested blocks."},
    {"name": "radius-xl", "value": "16px", "usage": "Cards and stat tiles."},
    {"name": "radius-2xl", "value": "20px", "usage": "The assistant panel and other overlays."},
    {"name": "radius-pill", "value": "999px", "usage": "Pills, chips, count badges, the Ask button."},
  ]},
  "motion": {"tokens": [
    {"name": "motion-fast", "value": "150ms", "usage": "Hover, press, popovers, menus, tooltips, toasts."},
    {"name": "motion-panel", "value": "300ms", "usage": "The assistant panel, a dialog opening, a view entering. The longest motion allowed."},
    {"name": "ease-out", "value": "cubic-bezier(0.2, 0.8, 0.2, 1)", "usage": "Easing for anything entering. Under prefers-reduced-motion every animation and transition is removed."},
  ]},
  "avatar": {"tokens": [
    {"name": "avatar-ink", "value": "#ffffff", "usage": "Initials on an avatar fill, in both themes."},
    {"name": "avatar-1", "value": "#713333", "usage": "Avatar fills, one per sender picked by a hash of the name. The same in both themes; each gives white initials 4.5:1 or more."},
    {"name": "avatar-2", "value": "#716133", "usage": "Avatar fill."},
    {"name": "avatar-3", "value": "#527133", "usage": "Avatar fill."},
    {"name": "avatar-4", "value": "#337142", "usage": "Avatar fill."},
    {"name": "avatar-5", "value": "#337171", "usage": "Avatar fill."},
    {"name": "avatar-6", "value": "#334271", "usage": "Avatar fill."},
    {"name": "avatar-7", "value": "#523371", "usage": "Avatar fill."},
    {"name": "avatar-8", "value": "#713361", "usage": "Avatar fill."},
  ]},
  "shadow": {"tokens": [
    {"name": "shadow-card", "value": {"dark": "inset 0 1px 0 rgba(255,255,255,0.03), 0 12px 32px -18px rgba(0,0,0,0.8)", "light": "0 1px 2px rgba(11,11,11,0.04), 0 10px 28px -20px rgba(11,11,11,0.25)"}, "usage": "Cards and tiles. Barely visible: the border does the separating."},
    {"name": "shadow-overlay", "value": {"dark": "0 30px 80px -20px rgba(0,0,0,0.7)", "light": "0 30px 80px -24px rgba(11,11,11,0.35)"}, "usage": "The assistant panel, tooltips, anything floating above the page."},
  ]},
}
w("tokens.json", json.dumps(tokens, indent=1, ensure_ascii=False) + "\n")

w("README.md", r'''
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
''')

css = r'''
.aide { margin: 0; padding: 16px; background: var(--bg); color: var(--text); font-family: var(--font-sans); font-size: 14.5px; line-height: 1.5; -webkit-font-smoothing: antialiased; }
.aide *, .aide *::before, .aide *::after { box-sizing: border-box; }
.aide button { font: inherit; color: inherit; cursor: pointer; }
.aide :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--radius-sm); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.stack { display: flex; flex-direction: column; gap: var(--space-3); }

.btn { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1-5); min-height: var(--size-control); padding: 0 var(--space-3-5); border-radius: var(--radius-md); background: var(--panel-2); border: 1px solid var(--line-strong); color: var(--text); font: var(--type-small); font-weight: 600; white-space: nowrap; }
.btn:hover { background: var(--hover); border-color: var(--text-2); }
.btn.small { min-height: var(--size-control-sm); padding: 0 var(--space-2-5); font-size: var(--type-caption-size); border-radius: var(--radius-sm); }
.btn.icon { padding: 0; width: var(--size-control); }
.btn.ghost { background: transparent; border-color: transparent; color: var(--text-2); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.btn.danger { background: transparent; border-color: var(--critical); color: var(--critical); }
.btn.active { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.btn[disabled] { opacity: 0.45; cursor: default; }
.btn svg { width: 14px; height: 14px; }

.pill { display: inline-block; font: var(--type-overline); letter-spacing: 0.04em; padding: 1px var(--space-2); border-radius: var(--radius-pill); white-space: nowrap; }
.pill.critical { background: var(--critical-soft); color: var(--critical); }
.pill.warning { background: var(--warning-soft); color: var(--warning); }
.pill.info { background: var(--hover); color: var(--text-2); }
.pill.good { background: var(--hover); color: var(--good); }
.pill.accent { background: var(--accent-soft); color: var(--accent); }
.tag { font-size: 11.5px; color: var(--text-2); border: 1px solid var(--line); border-radius: var(--radius-pill); padding: 2px 9px; }

.chip { display: inline-flex; align-items: center; gap: 5px; padding: 6px 12px; border-radius: var(--radius-pill); border: 1px solid var(--line-strong); color: var(--text-2); font-size: 13px; background: transparent; }
.chip.on { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
.chip.on svg { color: var(--accent); width: 13px; height: 13px; }

.card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-xl); padding: var(--space-5) var(--space-6); box-shadow: var(--shadow-card); }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-3); }
.card-head h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-2); letter-spacing: 0.01em; }
.link { color: var(--muted); font-size: 12.5px; }

.alert { display: flex; gap: 13px; padding: 14px 0; border-top: 1px solid var(--line); }
.alert:first-of-type { border-top: 0; padding-top: 4px; }
.alert-icon { display: grid; place-items: center; flex: none; width: 34px; height: 34px; border-radius: var(--radius-md); background: var(--hover); color: var(--text-2); }
.alert-icon svg { width: 17px; height: 17px; }
.alert.critical .alert-icon { background: var(--critical-soft); color: var(--critical); }
.alert.warning .alert-icon { background: var(--warning-soft); color: var(--warning); }
.alert-title { font-weight: 600; }
.alert-title .pill { margin-right: 8px; vertical-align: 1px; }
.alert p { margin: 3px 0 0; color: var(--text-2); font-size: 13.5px; }
.alert .row { margin-top: 10px; }

.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; }
.tile { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-xl); padding: 16px 18px; box-shadow: var(--shadow-card); }
.stat-label { color: var(--muted); font-size: 12.5px; }
.tile-value { font-family: var(--font-display); font-size: 25px; font-weight: 600; letter-spacing: -0.025em; margin-top: 4px; }
.stat-sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.tile.warn { border-color: var(--warning); }
.tile.warn .tile-value { color: var(--warning); }

.mail-row { display: flex; gap: var(--space-3); padding: 13px 16px; border-top: 1px solid var(--line); text-align: left; width: 100%; background: none; border-left: 0; border-right: 0; border-bottom: 0; }
.mail-row.selected { background: var(--accent-soft); box-shadow: inset 2px 0 0 var(--accent); }
.mail-row.handled .mail-main, .mail-row.handled .avatar { opacity: 0.6; }
.avatar { display: grid; place-items: center; flex: none; width: 34px; height: 34px; border-radius: 50%; color: #ffffff; font-size: 12px; font-weight: 650; }
.mail-main { display: flex; flex-direction: column; min-width: 0; flex: 1; gap: 1px; }
.mail-top { display: flex; justify-content: space-between; gap: 10px; }
.mail-top strong { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mail-top time { color: var(--muted); font-size: 12px; white-space: nowrap; }
.mail-subject { font-size: 13.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mail-detail { color: var(--text-2); font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mail-detail.reason { white-space: normal; }
.mail-group { margin: 0; padding: var(--space-3-5) var(--space-4) var(--space-1-5); font: var(--type-card-heading); color: var(--muted); }
.mail-note { margin: 0; padding: 0 var(--space-4) var(--space-2-5); font: var(--type-caption); color: var(--muted); }

.tabs { display: flex; gap: var(--space-1); padding: var(--space-2); }
.tab { min-height: var(--size-control-sm); padding: 0 var(--space-2-5); border: 0; border-radius: var(--radius-sm); background: none; color: var(--text-2); font: var(--type-card-heading); }
.tab span { color: var(--muted); margin-left: var(--space-1); }
.tab.on { background: var(--accent-soft); color: var(--text); box-shadow: inset 0 -2px 0 var(--accent); }

.nested { background: var(--panel-2); border-radius: var(--radius-lg); padding: var(--space-3) var(--space-3-5); font: var(--type-small); color: var(--text-2); }
.nested.warning { background: var(--warning-soft); color: var(--text); }
.nested.warning .pill { background: var(--panel); }
.nested h3 { margin: 0 0 var(--space-1-5); font: var(--type-card-heading); color: var(--muted); }
.nested p { margin: 0; max-width: 62ch; }
.nested strong { color: var(--text); font-weight: 600; }
.baseline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); }
.detail { font: var(--type-caption); color: var(--text-2); }
.text-link { color: var(--accent); }
.mismatch { padding: var(--space-2) var(--space-2-5); border-radius: var(--radius-sm); background: var(--warning-soft); margin-bottom: var(--space-1-5); }

.reader-head { display: flex; gap: var(--space-3); align-items: flex-start; }
.reader-head h2 { margin: 0; font: var(--type-title); letter-spacing: var(--type-title-tracking); }
.reader-head p { margin: 0; font: var(--type-small); color: var(--text-2); }
.mail-text { max-width: 62ch; line-height: 1.6; }
.mail-text p { margin: 0 0 var(--space-3); white-space: pre-wrap; overflow-wrap: anywhere; }

.item-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-3) 0; border-top: 1px solid var(--line); }
.item-row:first-child { border-top: 0; }
.item-row .grow { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
.provider-mark { display: grid; place-items: center; flex: none; width: var(--size-icon-tile); height: var(--size-icon-tile); border-radius: var(--radius-md); background: var(--panel-2); border: 1px solid var(--line); color: var(--text-2); font: var(--type-caption); font-weight: 650; }
.progress { height: 6px; border-radius: var(--radius-pill); background: var(--panel-2); overflow: hidden; }
.progress div { height: 100%; border-radius: inherit; background: var(--accent); }

.list { list-style: none; margin: 0; padding: 0; }
.list li { display: flex; align-items: center; gap: 11px; padding: 9px 0; border-top: 1px solid var(--line); font-size: 13.5px; }
.list li:first-child { border-top: 0; }
.list .grow { flex: 1; min-width: 0; }
.check { display: grid; place-items: center; flex: none; width: 19px; height: 19px; border-radius: 50%; border: 1.5px solid var(--line-strong); background: none; color: transparent; padding: 0; }
.check.on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.check svg { width: 12px; height: 12px; }
.is-done .grow { text-decoration: line-through; color: var(--muted); }
.dot-mark { width: 7px; height: 7px; margin: 0 6px; border-radius: 50%; background: var(--muted); flex: none; }
.dot-mark.in { background: var(--good); }
.num { font-variant-numeric: tabular-nums; }
.when { color: var(--muted); font-size: 12.5px; min-width: 74px; text-align: right; white-space: nowrap; }
.when.late { color: var(--critical); }

.side { width: var(--size-sidebar); display: flex; flex-direction: column; gap: 22px; padding: 20px 14px; background: var(--side); border: 1px solid var(--line); border-radius: var(--radius-xl); }
.brand { display: flex; align-items: center; gap: 10px; padding: 2px 8px; font-weight: 650; font-size: 16px; letter-spacing: -0.01em; }
.logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--radius-md); background: var(--accent); color: var(--accent-ink); font-weight: 750; font-size: 15px; }
.nav { display: flex; flex-direction: column; gap: 2px; }
.nav button { display: flex; align-items: center; gap: 11px; padding: 9px 10px; border: 0; background: none; border-radius: var(--radius-md); color: var(--text-2); font-weight: 500; text-align: left; }
.nav button span { flex: 1; }
.nav button svg { width: 17px; height: 17px; }
.nav button.on { background: var(--accent-soft); color: var(--text); font-weight: 600; box-shadow: inset 2px 0 0 var(--accent); }
.nav button.on svg { color: var(--accent); }
.nav em { font-style: normal; font-size: 11.5px; font-weight: 600; min-width: 20px; text-align: center; padding: 1px 6px; border-radius: var(--radius-pill); background: var(--hover); color: var(--text-2); }
.nav button.on em { background: var(--accent); color: var(--accent-ink); }

.bubble { max-width: 90%; padding: 10px 14px; border-radius: 16px; }
.bubble.from-user { align-self: flex-end; background: var(--accent); color: var(--accent-ink); border-bottom-right-radius: 5px; }
.bubble.from-assistant { align-self: flex-start; background: var(--panel-2); border: 1px solid var(--line); border-bottom-left-radius: 5px; }
.composer { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 14px; border: 1px solid var(--line-strong); border-radius: var(--radius-xl); background: var(--panel-2); color: var(--muted); }
.composer span { flex: 1; }
.send { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; border: 0; background: var(--accent); color: var(--accent-ink); }
.send svg { width: 16px; height: 16px; }

.chart .grid { stroke: var(--grid); stroke-width: 1; }
.chart .axis { stroke: var(--axis); stroke-width: 1; }
.chart .tick { fill: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.chart .buffer { stroke: var(--warning); stroke-width: 1; stroke-dasharray: 2 4; }
.chart .line { fill: none; stroke: var(--series); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.chart .line.projected { stroke-dasharray: 5 5; }
.chart .area { fill: var(--series); opacity: 0.1; }
.chart .dot { fill: var(--series); stroke: var(--panel); stroke-width: 2; }
.chart .mark { fill: var(--text-2); font-size: 11.5px; font-weight: 550; }
.chart-key { display: flex; gap: 16px; color: var(--muted); font-size: 12px; margin-top: 6px; }
.key-line { display: inline-block; width: 18px; border-top: 2px solid var(--series); vertical-align: middle; margin-right: 5px; }
.key-line.dashed { border-top-style: dashed; }

.legend { display: flex; gap: 16px; color: var(--muted); font-size: 12px; margin-bottom: 12px; }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; }
.sw.fixed, .seg.fixed { background: var(--series); }
.sw.variable, .seg.variable { background: var(--series-soft); }
.bars { display: grid; gap: 9px; }
.bar-row { display: grid; grid-template-columns: 104px minmax(0, 1fr) 72px; align-items: center; gap: 10px; font-size: 13.5px; }
.bar-label { color: var(--text-2); }
.bar-track { display: flex; gap: 2px; height: 14px; }
.seg { height: 100%; min-width: 3px; }
.seg:last-child { border-radius: 0 4px 4px 0; }
.bar-row .num { text-align: right; font-weight: 550; }

/* ---------- stage 2 patterns (built in packages/ui/src/styles/ui.css and siblings) ---------- */
.table-wrap { overflow-x: auto; }
.table { width: 100%; border-collapse: separate; border-spacing: 0; font: var(--type-small); color: var(--text-2); }
.table th { text-align: left; padding: var(--space-2) var(--space-2-5); border-bottom: 1px solid var(--line); white-space: nowrap; font: var(--type-overline); letter-spacing: var(--type-overline-tracking); text-transform: uppercase; color: var(--muted); }
.table td { padding: var(--space-2-5); border-bottom: 1px solid var(--line); }
.table tr:last-child td { border-bottom: 0; }
.table .end { text-align: right; }
.table .strong { color: var(--text); }
.table .pos { color: var(--good); }
.table tr.selected td { background: var(--accent-soft); }
.table tr.selected td:first-child { box-shadow: inset 2px 0 0 var(--accent); }
.table tr.flagged td { background: var(--critical-soft); }

.scrim { position: relative; padding: var(--space-9) var(--space-4); background: var(--scrim); border-radius: var(--radius-xl); display: flex; justify-content: center; }
.dialog { width: min(560px, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-2xl); box-shadow: var(--shadow-overlay); padding: var(--space-6) calc(var(--space-6) + var(--space-1)); }
.dialog h3 { margin: 0; font: var(--type-title); letter-spacing: var(--type-title-tracking); }
.dialog p { margin: var(--space-1-5) 0 var(--space-3-5); color: var(--text-2); }
.dialog-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-5); }

.popover { display: inline-flex; flex-direction: column; gap: 1px; min-width: 200px; padding: var(--space-1-5); background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--radius-lg); box-shadow: var(--shadow-overlay); }
.menu-item { display: flex; align-items: center; gap: var(--space-2-5); min-height: 34px; padding: var(--space-1-5) var(--space-2-5); border-radius: var(--radius-md); font: var(--type-small); color: var(--text); }
.menu-item svg { width: 15px; height: 15px; color: var(--muted); }
.menu-item.focused { background: var(--hover); }
.menu-item.selected { background: var(--accent-soft); box-shadow: inset 2px 0 0 var(--accent); }
.menu-item.danger, .menu-item.danger svg { color: var(--critical); }
.menu-item .hint { margin-left: auto; color: var(--muted); font: var(--type-caption); }
.menu-sep { height: 1px; margin: var(--space-1) var(--space-1-5); background: var(--line); }

.field { display: inline-flex; flex-direction: column; gap: var(--space-1); }
.label { font: var(--type-caption); color: var(--muted); }
.input { min-height: var(--size-control); padding: 0 var(--space-2-5); border-radius: var(--radius-md); background: var(--panel-2); color: var(--text); border: 1px solid var(--line-strong); font: var(--type-body); display: flex; align-items: center; gap: var(--space-1-5); }
.input.focused { border-color: var(--accent); outline: 2px solid var(--accent); outline-offset: 1px; }
.input .placeholder { color: var(--muted); }
.select-trigger { justify-content: space-between; min-width: 180px; font-weight: 550; }
.input svg { flex: none; width: 14px; height: 14px; color: var(--muted); }
.select-trigger { white-space: nowrap; font: var(--type-small); font-weight: 550; }

.tooltip { display: inline-block; max-width: 280px; padding: var(--space-1-5) var(--space-2-5); border-radius: var(--radius-lg); background: var(--panel-2); border: 1px solid var(--line-strong); color: var(--text); box-shadow: var(--shadow-overlay); font: var(--type-caption); }

.toast { display: inline-flex; align-items: center; gap: var(--space-3); padding: var(--space-2-5) var(--space-2) var(--space-2-5) var(--space-3-5); background: var(--panel-2); border: 1px solid var(--line-strong); border-radius: var(--radius-lg); box-shadow: var(--shadow-overlay); font: var(--type-small); }

.skeleton { display: block; background: var(--panel-2); border-radius: var(--radius-pill); height: 12px; }
.skeleton.figure { height: 26px; border-radius: var(--radius-md); }
.skeleton.block { height: 120px; border-radius: var(--radius-lg); }
.skeleton-group { display: flex; flex-direction: column; gap: var(--space-2-5); }

.palette { width: min(640px, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-2xl); box-shadow: var(--shadow-overlay); overflow: hidden; }
.palette-search { display: flex; align-items: center; gap: var(--space-2-5); padding: var(--space-3-5) var(--space-4); border-bottom: 1px solid var(--line); color: var(--muted); font: var(--type-large); }
.palette-search svg { width: 17px; height: 17px; }
.palette-list { padding: var(--space-2); }
.palette-title { padding: var(--space-1-5) var(--space-3); font: var(--type-overline); letter-spacing: var(--type-overline-tracking); text-transform: uppercase; color: var(--muted); }
.palette-item { display: flex; align-items: center; gap: var(--space-3); padding: 9px var(--space-3); border-radius: var(--radius-md); }
.palette-item svg { width: 16px; height: 16px; color: var(--muted); }
.palette-item.focused { background: var(--accent-soft); box-shadow: inset 2px 0 0 var(--accent); }
.palette-item.focused svg { color: var(--accent); }
.palette-item .hint { margin-left: auto; color: var(--muted); font: var(--type-caption); }
.palette-foot { display: flex; gap: var(--space-4); padding: var(--space-2-5) var(--space-4); border-top: 1px solid var(--line); font: var(--type-caption); color: var(--muted); }
kbd { font: 500 var(--type-overline-size)/1.4 var(--font-sans); color: var(--muted); border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 1px var(--space-1-5); }

.drop { position: relative; height: 200px; border-radius: var(--radius-xl); background: color-mix(in srgb, var(--bg) 82%, transparent); border: 1px solid var(--line); }
.drop-frame { position: absolute; inset: var(--space-4); display: grid; place-items: center; text-align: center; padding: var(--space-6); border: 2px dashed var(--accent); border-radius: var(--radius-xl); background: var(--accent-soft); }
.drop-title { font: var(--type-figure-sm); letter-spacing: var(--type-figure-sm-tracking); }
.drop-body { margin: var(--space-2) auto 0; max-width: 46ch; color: var(--text-2); }

.segmented { display: inline-flex; gap: var(--space-1); padding: 3px; border-radius: var(--radius-md); background: var(--panel-2); }
.segment { min-height: 28px; padding: 0 var(--space-3); border-radius: var(--radius-sm); border: 0; background: transparent; color: var(--text-2); font: var(--type-small); font-weight: 600; }
.segment.on { background: var(--panel); color: var(--text); box-shadow: inset 0 0 0 1px var(--line-strong), var(--shadow-card); }

.choices { display: flex; flex-direction: column; gap: var(--space-2); max-width: 520px; }
.choice { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-3-5); border: 1px solid var(--line-strong); border-radius: var(--radius-lg); }
.choice.on { border-color: var(--accent); background: var(--accent-soft); }
.choice-mark { flex: none; display: grid; place-items: center; width: 16px; height: 16px; border-radius: 50%; border: 1.5px solid var(--line-strong); background: var(--panel); }
.choice.on .choice-mark { border-color: var(--accent); }
.choice.on .choice-mark::after { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
.choice-text { flex: 1; display: flex; flex-direction: column; }
.choice-text strong { font-weight: 600; }
.choice-text span { font-size: var(--type-card-heading-size); color: var(--text-2); }

.checkbox, .switch { display: inline-flex; align-items: center; gap: var(--space-2); font: var(--type-small); }
.checkbox-box { display: grid; place-items: center; width: 18px; height: 18px; border-radius: calc(var(--radius-sm) / 2); border: 1.5px solid var(--line-strong); background: var(--panel-2); color: var(--accent-ink); }
.checkbox.on .checkbox-box { background: var(--accent); border-color: var(--accent); }
.checkbox-box svg { width: 12px; height: 12px; }
.switch-track { display: inline-flex; align-items: center; width: 36px; height: 20px; padding: 2px; border-radius: var(--radius-pill); background: var(--panel-2); border: 1px solid var(--line-strong); }
.switch-thumb { width: 14px; height: 14px; border-radius: 50%; background: var(--text-2); }
.switch.on .switch-track { background: var(--accent); border-color: var(--accent); }
.switch.on .switch-thumb { transform: translateX(16px); background: var(--accent-ink); }

.update-card { width: 208px; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: var(--space-3); display: flex; flex-direction: column; }
.update-head { display: flex; gap: var(--space-2); align-items: center; font: var(--type-small); font-weight: 600; }
.update-dot { width: 8px; height: 8px; border-radius: var(--radius-pill); background: var(--accent); flex: none; }
.update-card p { margin: var(--space-1) 0 var(--space-2-5); font: var(--type-caption); color: var(--text-2); }
.update-card .btn { width: 100%; }

.empty-card { max-width: 620px; }
.empty-card h3 { margin: 0; font: var(--type-title); letter-spacing: var(--type-title-tracking); }
.empty-card > p { margin: var(--space-1-5) 0 0; color: var(--text-2); }
.empty-drop { margin-top: var(--space-4); border: 2px dashed var(--line-strong); border-radius: var(--radius-xl); padding: var(--space-9) var(--space-6); text-align: center; }
.empty-drop p { margin: var(--space-1-5) auto var(--space-4); color: var(--text-2); max-width: 48ch; }
'''
w("components/bundle.css", css)

FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400..700&family=Space+Grotesk:wght@500..700&display=swap">'
ICON = {
 "bell": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3"/></svg>',
 "x": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
 "check": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
 "shield": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4M12 16h.01"/></svg>',
 "triangle": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4M12 17h.01"/></svg>',
 "grid": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
 "inbox": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1"/></svg>',
 "wallet": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>',
 "arrow": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
}

def preview(name, group, height, body, summary, guide):
    w(f"components/{name}/preview.html", f'''<!-- @dsCard group="{group}" height={height} -->
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>{name} — preview</title>{FONTS}</head>
<body class="aide">
{body.strip()}
</body>
</html>
''')
    w(f"components/{name}/README.md", f"{summary}\n\n{textwrap.dedent(guide).strip()}\n")

preview("Button", "Actions", 76, f'''
<div class="row">
  <button class="btn primary">{ICON["bell"]} Remind me</button>
  <button class="btn">Mark as handled</button>
  <button class="btn ghost">{ICON["x"]} Dismiss</button>
  <button class="btn active">What counts as important</button>
  <button class="btn" disabled>Add</button>
  <button class="btn small primary">{ICON["bell"]} Remind me</button>
  <button class="btn small ghost">{ICON["x"]} Dismiss</button>
  <button class="btn danger">Remove account</button>
  <button class="btn icon ghost" aria-label="Close">{ICON["x"]}</button>
</div>''',
"A labelled action. Five looks: primary, default, ghost, danger and active, in two sizes.",
'''
Built on React Aria's `Button` (`components/ui/Button.tsx`: `variant` primary, secondary, ghost or danger; `size` medium or small; `icon` for icon-only).

- **Primary** (`.btn.primary`): the one action a card recommends. At most one per card or row group.
- **Default** (`.btn`): every other action. `panel-2` ground with a `line-strong` border, so its edge reads at 3:1.
- **Ghost** (`.btn.ghost`): low-stakes or dismissive actions next to a stronger one.
- **Danger** (`.btn.danger`): the destructive button of a confirmation dialog, outlined in `critical`. Nowhere else.
- **Active** (`.btn.active`): a toggle that is currently on.
- **Sizes**: medium is `size-control` (36px) tall, small (`.btn.small`) is `size-control-sm` (30px), for rows, alerts, toasts and tables. Labels are `small` at weight 600 (the stage 2 screens replaced the prototype's 550). Icon-only buttons (`.btn.icon`) are square and carry an `aria-label`.

You provide the label, an optional leading Lucide icon (14px), and the handler. The label is a verb phrase in sentence case that says what happens. Disabled buttons keep their label and drop to 45% opacity; say nearby why the action is unavailable if it is not obvious.
''')

preview("Pill", "Status", 60, '''
<div class="row">
  <span class="pill critical">Urgent</span>
  <span class="pill warning">Check</span>
  <span class="pill info">FYI</span>
  <span class="pill warning">Missing</span>
  <span class="pill critical">Flagged</span>
  <span class="tag">Bills &amp; payments</span>
</div>''',
"A short state label. Severity pills carry a word and a colour; the tag is a neutral category label.",
'''
- `.pill.critical` "Urgent", `.pill.warning` "Check", `.pill.info` "FYI" lead an alert title.
- "Missing" marks a recurring payment that has not appeared; "Flagged" marks a transaction an alert points at.
- `.tag` names a category and has no state meaning.

Pills use the `overline` style (11.5px, weight 650) with 0.04em tracking, not uppercased, and `space-2` side padding, as drawn in the stage 2 screens. They never wrap.

You provide one or two words. The word carries the meaning; the colour only reinforces it. Do not invent new colours for new states: pick the closest of the three severities.
''')

preview("Chip", "Actions", 64, f'''
<div class="row">
  <button class="chip on" aria-pressed="true">{ICON["check"]} Bills &amp; payments</button>
  <button class="chip on" aria-pressed="true">{ICON["check"]} Real people</button>
  <button class="chip" aria-pressed="false">Newsletters</button>
  <button class="chip" aria-pressed="false">Promotions</button>
</div>''',
"A toggle in a set of choices, used for the importance categories in Inbox.",
'''
A chip is a button with `aria-pressed`. On: `accent-soft` ground, `accent` border and a check icon, so the state does not depend on colour alone. Off: outline only.

You provide the label and the pressed state. Use chips for a small set of independent on/off choices shown together; use a button for an action.
''')

preview("Card", "Surfaces", 190, '''
<section class="card" style="max-width:520px">
  <header class="card-head"><h2>Coming up</h2><span class="link">Reminders →</span></header>
  <ul class="list">
    <li><span class="dot-mark"></span><span class="grow">Belmont Property Mgmt</span><span class="num">-€1,180.00</span><span class="when">Tomorrow</span></li>
    <li><span class="dot-mark in"></span><span class="grow">Northwind Labs Payroll</span><span class="num">+€3,150.00</span><span class="when">In 3 days</span></li>
    <li><span class="dot-mark"></span><span class="grow">Koa Mobile</span><span class="num">-€19.99</span><span class="when">In 6 days</span></li>
  </ul>
</section>''',
"The container for one topic: a quiet heading, an optional link to the full view, then content.",
'''
`panel` ground, `line` border, `radius-xl`, `shadow-card`, padding `space-5` by `space-6`.

You provide a heading in sentence case (`card-heading` style), optionally one link on the right that goes to the full view, and the content. The heading is deliberately small: the first row of content is what the eye should land on. Do not put a card inside a card; nested blocks use `panel-2` or `accent-soft` with `radius-lg`. A card with nothing to show keeps its heading and says so in one muted sentence.
''')

preview("Alert", "Status", 250, f'''
<section class="card" style="max-width:620px">
  <div class="alert critical">
    <span class="alert-icon">{ICON["shield"]}</span>
    <div>
      <div class="alert-title"><span class="pill critical">Urgent</span>Unfamiliar payment of €249.00</div>
      <p>CRYPTOVLT*ONLINE VILNIUS has never appeared on your account before, and the amount is well above your usual card spend.</p>
      <div class="row"><button class="btn small">{ICON["bell"]} Remind me</button><button class="btn small ghost">{ICON["x"]} Dismiss</button></div>
    </div>
  </div>
  <div class="alert warning">
    <span class="alert-icon">{ICON["triangle"]}</span>
    <div>
      <div class="alert-title"><span class="pill warning">Check</span>Aegis Insurance has not been paid this month</div>
      <p>Usually €46.20 around this date for the last 6 months. Nothing has gone out for 4 days past the usual date.</p>
    </div>
  </div>
</section>''',
"One thing that needs the user: what happened, why it matters, and what they can do.",
'''
An alert row is an icon tile, a severity pill with the title, one or two sentences of detail, then actions.

You provide:
- **Severity**: critical, warning or info. It sets the pill word and the icon tile tint.
- **Title**: the fact, with the amount or name in it. "Charged twice by Maison Sora".
- **Detail**: the evidence and the consequence, in plain numbers.
- **Actions**: at most one suggested follow-up ("Remind me") and "Dismiss".

Order alerts by severity. Never show an alert the user cannot act on or dismiss. An alert about a projection says so.
''')

preview("StatTile", "Data", 130, '''
<div class="tiles">
  <div class="tile"><div class="stat-label">Current balance</div><div class="tile-value">€1,560.18</div></div>
  <div class="tile warn"><div class="stat-label">Lowest point, next 30 days</div><div class="tile-value">€230.50</div><div class="stat-sub">In 2 days</div></div>
  <div class="tile"><div class="stat-label">Estimated monthly spend</div><div class="tile-value">€2,466</div><div class="stat-sub">€684 left from income</div></div>
</div>''',
"One figure with its label and an optional line of context.",
'''
You provide a label (what the number is), the value (formatted for the user's locale and currency), and optionally one line of context that makes the number meaningful, such as when it happens or what it leaves.

Use tiles only at the top of a view where the figures are the summary; three or four at most. `.tile.warn` marks a figure below the user's safety buffer: the border and value turn `warning`, and the context line says when. Values use the `figure-sm` style in the display family.
''')

preview("MailRow", "Mail", 470, '''
<section class="card" style="padding:0;overflow:hidden;max-width:440px">
  <h2 class="mail-group">Important · 2</h2>
  <button class="mail-row selected"><span class="avatar" style="background:var(--avatar-4)">CL</span><span class="mail-main"><span class="mail-top"><strong>Claire Lemaire</strong><time>09:12</time></span><span class="mail-subject">Two documents missing for your return</span><span class="mail-detail">Hello, I am finishing your file and I still need two documents</span></span></button>
  <button class="mail-row"><span class="avatar" style="background:var(--avatar-1)">BR</span><span class="mail-main"><span class="mail-top"><strong>Banque Riveline</strong><time>Yesterday</time></span><span class="mail-subject">Your November statement is available</span><span class="mail-detail">Statement imported: 38 transactions</span></span></button>
  <button class="mail-row handled"><span class="avatar" style="background:var(--avatar-5)">ÉD</span><span class="mail-main"><span class="mail-top"><strong>École des Tilleuls</strong><time>Dec 18</time></span><span class="mail-subject">School trip on January 14: form to return</span><span class="mail-detail">Handled</span></span></button>
  <h2 class="mail-group" style="border-top:1px solid var(--line)">Not sorted · 14</h2>
  <p class="mail-note">Aide has no model set up, so it cannot tell which of these matter. Newest first.</p>
  <button class="mail-row"><span class="avatar" style="background:var(--avatar-7)">LC</span><span class="mail-main"><span class="mail-top"><strong>La Lettre du Canal</strong><time>07:00</time></span><span class="mail-subject">This week: the market moves to the quay</span><span class="mail-detail reason">Newsletter · it has an unsubscribe header</span></span></button>
</section>''',
"An email in a list: who, when, the subject, and one more line. Rows sit under group headings.",
'''
`components/mail/MailList.tsx`. The avatar (`size-icon-tile`) shows the sender's initials in `avatar-ink` on one of `avatar-1` … `avatar-8`, picked by a hash of the name; each fill gives 4.5:1 or more.

The last line is what matters most: the first line of the message; what became of its statement; "Handled"; in the filtered-out list, the reason, which wraps rather than truncates. A recap goes there once a model writes one.

States: default, selected (`accent-soft` with an inset `accent` edge) and handled (0.6 opacity and the word, still in its place). Sender, subject and first line truncate. The whole row is one button. A list is one stop of the Tab key: arrows, Home and End move, Enter opens and moves the focus to the reader, Escape comes back.

A group heading gives its name and count ("Not sorted · 14"), a note when the group needs explaining, and "Show 11 more" at its end.
''')

preview("Tabs", "Navigation", 90, '''
<div class="tabs"><button class="tab on">To read <span>17</span></button><button class="tab">Filtered out <span>42</span></button></div>''',
"Two or three lists that share a place, each with its count.",
'''
Built on React Aria's `Tabs`, in `views/Inbox.tsx`. The selected tab has `accent-soft` and an underline in `accent`, so it is not told by colour alone. Use Segmented for two views of the same thing, tabs for two different lists.
''')

preview("MailReader", "Mail", 420, '''
<article class="card stack" style="max-width:640px">
  <div class="reader-head"><span class="avatar" style="background:var(--avatar-4)">CL</span><div style="flex:1;min-width:0"><h2>Two documents missing for your return</h2><p>Claire Lemaire · claire@cabinet-lemaire.example</p><p class="detail">Today at 09:12 · to your Outlook mailbox</p></div><span class="pill accent">Always shown</span></div>
  <div class="row"><button class="btn primary small">Mark as handled</button><button class="btn small" aria-pressed="true" style="border-color:var(--accent);background:var(--accent-soft)">✓ Always show this sender</button><button class="btn ghost small">Never show</button></div>
  <div class="mail-text"><p>Hello,</p><p>I am finishing your file and I still need two documents before Friday.</p><p>Kind regards,\nClaire Lemaire</p></div>
  <p class="detail" style="margin:0">Shown as text. Aide never loads images or anything else from the sender, and does not mark this email as read in your mailbox.</p>
</article>''',
"One email, as text, with why it is where it is and what to do with it.",
'''
`components/mail/Reader.tsx`. In order: sender, date and mailbox with the triage pill; the reason banner, if any; a statement; the actions; the text; links; attachments; the closing note.

The pill says in a word or two what decided ("Always shown", "Bank", "Newsletter", "Not sorted"): `accent` in the important group, neutral elsewhere. A rule that is on is a pressed button with a check. Below 760px the sender's rules are behind one "Sender…" menu. A rule that comes from the domain is said in a sentence, with a way to the settings, since the buttons speak of the address.
''')

preview("ReasonBanner", "Mail", 120, '''
<div class="nested row" style="max-width:640px"><p style="flex:1 1 260px"><strong>Filtered out because it is a newsletter.</strong> The message carries an unsubscribe header, which only mailing lists send.</p><button class="btn small">Show it anyway</button><button class="btn ghost small">Always show this sender</button></div>''',
"Why Aide decided something the user may disagree with, and the way back.",
'''
In the reader of a filtered or corrected email. The cause in bold, the evidence after it, then the two corrections: this one alone, and its sender from now on. Neutral, on `panel-2`: a filtered email is not a problem.
''')

preview("LinkList", "Mail", 170, '''
<div class="nested" style="max-width:640px"><h3>Links in this message</h3>
  <div class="mismatch baseline"><a class="text-link" href="#">https://www.banque-riveline.example</a><span class="detail">opens site-inconnu.example in your browser</span><span class="detail" style="flex-basis:100%"><span class="pill warning">Check</span> The text of this link names another site than the one it opens.</span></div>
  <div class="baseline"><a class="text-link" href="#">Client area</a><span class="detail">opens espace.cabinet-lemaire.example in your browser</span></div>
</div>''',
"The links of a message, each with the site it really opens.",
'''
Links are taken out of the text and listed. Six at first, then "Show 12 more links". Only web addresses are ever links.
''')

preview("AttachmentRow", "Mail", 520, '''
<div class="stack" style="max-width:640px">
<div class="nested"><h3>Attachment</h3><div class="baseline"><strong>Mandate-2025-signed.pdf</strong><span class="detail">PDF, 184 KB · not downloaded, open it in your mail app</span></div></div>
<div class="nested stack"><div class="baseline"><strong>Statement-4417-2026-11.ofx</strong><span class="detail">OFX, 31 KB · not downloaded yet</span></div><p>This attachment looks like a bank statement. Aide imports it only if you say so, because you have not marked this sender as a bank.</p><div class="row"><button class="btn primary small">Import this statement</button><button class="btn small">Import, and mark the sender as a bank</button><button class="btn ghost small">Not now</button></div></div>
<div class="nested stack"><div class="baseline"><span class="pill good">Imported</span><strong>Releve-2026-11.csv</strong><span class="detail">CSV, 14 KB</span></div><p>38 transactions added to Current account, from Nov 1 to Nov 30.</p><div class="row"><button class="btn small">See them in Money</button><button class="btn ghost small">Undo this import</button></div></div>
<div class="nested warning stack"><div class="baseline"><span class="pill warning">Check</span><strong>Releve-2026-12.csv</strong><span class="detail">CSV, 15 KB</span></div><p>Aide does not recognise the columns of this file, so nothing was imported.</p><div class="row"><button class="btn small">Check the columns</button><button class="btn ghost small">Skip this file</button></div></div>
</div>''',
"A file attached to an email: a name, unless it is a bank statement.",
'''
`components/mail/Reader.tsx` and `StatementCard.tsx`. A plain attachment is its name, kind and size, and says it was not downloaded. Images placed in the text are counted, not listed.

A statement has a state: offered (no pill), on its way, imported (`good`), check and not imported (`warning-soft`), left out. Each says what happened and what can be done; one that needs an answer opens the import dialog at its question.
''')

preview("MailboxRow", "Mail", 250, '''
<section class="card" style="max-width:720px">
  <div class="item-row"><span class="provider-mark">O</span><div class="grow"><strong>camille.roux@outlook.example</strong> <span class="pill good">Up to date</span><div class="detail">Outlook, signed in with Microsoft · 312 emails kept</div></div><button class="btn small">Sync now</button><button class="btn ghost small">Remove</button></div>
  <div class="item-row"><span class="provider-mark">G</span><div class="grow"><strong>camille.roux@gmail.example</strong> <span class="pill accent">Syncing</span><div class="detail">Reading the last 30 days, newest first: 320 of 870</div><div class="progress" style="max-width:420px;margin-top:var(--space-2)"><div style="width:37%"></div></div></div><button class="btn ghost small">Remove</button></div>
  <div class="item-row"><span class="provider-mark">F</span><div class="grow"><strong>c.roux@fastmail.example</strong> <span class="pill warning">Sign-in needed</span><div class="detail">The server refused the app password, so nothing new has arrived since Dec 19.</div></div><button class="btn small">Enter a new app password</button><button class="btn ghost small">Remove</button></div>
</section>''',
"A connected mailbox: its address, its state in a pill, what the state means, and the one thing to do about it.",
'''
`components/mail/MailboxesSection.tsx`. States: up to date (`good`), syncing (`accent`), sign-in needed (`warning`), cannot connect (`critical`). The sentence says why, since when, and what stays. One action per state, then "Remove".

The mark is the provider's initial, never its logo.
''')

preview("ProgressBar", "Feedback", 100, '''
<div class="stack" style="max-width:420px"><div class="progress" role="progressbar" aria-valuenow="37" aria-label="First sync"><div style="width:37%"></div></div><p class="detail" style="margin:0">320 of 870 emails, newest first. You can already read what is here.</p></div>''',
"How far something long has come, when the end is known.",
'''
Built on React Aria's `ProgressBar` (`components/ui/ProgressBar.tsx`). 6px, `accent` on `panel-2`, always with the figures in words beside it. Used for the first read of a mailbox, over what is already there. Unknown length: a sentence, no bar.
''')

preview("ProviderChoice", "Mail", 230, '''
<div class="stack" style="max-width:520px;gap:var(--space-2)">
  <div class="nested baseline" style="border:1px solid var(--accent);background:var(--accent-soft)"><strong style="flex:1">Outlook, Hotmail, Live</strong><span class="detail">Sign in with Microsoft</span></div>
  <div class="nested baseline" style="border:1px solid var(--line-strong);background:none"><strong style="flex:1">Gmail</strong><span class="detail">App password</span></div>
  <div class="nested baseline" style="border:1px solid var(--line-strong);background:none"><strong style="flex:1">Another provider</strong><span class="detail">Server and password</span></div>
</div>''',
"Where a mailbox is, and how its sign-in will go.",
'''
A ChoiceGroup in a column (`components/mail/AddMailboxDialog.tsx`): the provider by name, no logo, and on the right what it will ask for, so nobody starts without what they need.
''')

preview("SwitchCard", "Controls", 120, '''
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-3);max-width:480px">
  <div class="nested"><span class="switch"><span class="switch-track"><span class="switch-thumb"></span></span><strong>Newsletters</strong></span><div class="detail">Filtered out · 23</div></div>
  <div class="nested"><span class="switch on"><span class="switch-track"><span class="switch-thumb"></span></span><strong>Automated updates</strong></span><div class="detail">Shown, not sorted · 6</div></div>
</div>''',
"A switch with what it does now, and how much it concerns.",
'''
`components/mail/ImportanceCard.tsx`: a Switch with its name, and under it the state in words with a count ("Filtered out · 23"), on `panel-2`. Side by side while they fit, stacked below. It applies at once; the words change with it.
''')

preview("RuleRow", "Mail", 230, '''
<section class="card" style="max-width:640px">
  <div class="item-row"><div class="grow"><strong>claire@cabinet-lemaire.example</strong><div class="detail">Claire Lemaire</div></div><span class="pill accent">Always show</span><button class="btn ghost small">Remove rule</button></div>
  <div class="item-row"><div class="grow"><strong>ecole-des-tilleuls.example</strong><div class="detail">Everyone at this domain</div></div><span class="pill accent">Always show</span><button class="btn ghost small">Remove rule</button></div>
  <div class="item-row"><div class="grow"><strong>liste@rando38.example</strong><div class="detail">Forum Rando 38</div></div><span class="pill info">Never show</span><button class="btn ghost small">Remove rule</button></div>
</section>''',
"A rule the user set: what it is about, who that is, and what it says.",
'''
`components/mail/ImportanceCard.tsx`. The address or domain wraps, never truncates: it is what the rule matches. A sender can carry two rules ("Always show" and "Bank"). Removing takes one press and offers Undo.
''')

preview("ImportRow", "Lists", 160, '''
<section class="card" style="max-width:640px">
  <div class="item-row"><div class="grow"><strong>Releve-2026-11.csv</strong><div class="detail">38 added, 2 skipped · Current account · from an <a class="text-link" href="#">email from Banque Riveline</a>, Dec 20</div></div><button class="btn ghost small">Undo</button></div>
  <div class="item-row"><div class="grow"><strong>statement.csv</strong><div class="detail">undone on Dec 14 · from the import folder, Dec 12</div></div></div>
</section>''',
"One import in the history: the file, what it added, where it came from.",
'''
`components/money/ImportsCard.tsx`. The source is a link when it is an email. "Undo" asks first: the core deletes what the import added. An undone import stays in the list and says so.
''')

preview("ListRow", "Lists", 170, f'''
<section class="card" style="max-width:520px">
  <ul class="list">
    <li><button class="check" aria-label="Complete Book train tickets"></button><span class="grow">Book train tickets for the holidays</span><span class="when">In 2 days</span></li>
    <li><button class="check" aria-label="Complete Call bank"></button><span class="grow">Call bank: unknown sign-in</span><span class="when late">Yesterday</span></li>
    <li class="is-done"><button class="check on" aria-label="Reopen Pay insurance">{ICON["check"]}</button><span class="grow">Pay Aegis Insurance premium</span><span class="when">Dec 1</span></li>
  </ul>
</section>''',
"A reminder or scheduled item: a leading mark, a title that can shrink, and a trailing date or amount.",
'''
You provide the title and the trailing value. The leading mark is a check circle for something the user does, or a dot for something that happens to them (a payment leaving, salary arriving; `good` for money coming in).

A due date in the past turns `critical` and still reads as a relative date. Completed rows keep their place in a Done list with a filled check and struck-through title.
''')

preview("Sidebar", "Navigation", 250, f'''
<nav class="side">
  <div class="brand"><span class="logo">A</span><span>Aide</span></div>
  <div class="nav">
    <button class="on" aria-current="page">{ICON["grid"]}<span>Today</span></button>
    <button>{ICON["inbox"]}<span>Inbox</span><em>8</em></button>
    <button>{ICON["wallet"]}<span>Money</span><em>4</em></button>
    <button>{ICON["bell"]}<span>Reminders</span><em>2</em></button>
  </div>
</nav>''',
"The app's main navigation, with the brand mark and a count of open items per view.",
'''
You provide the views (icon, name, count of items needing attention) and which one is current. Counts show open items only and disappear at zero. The current item has an `accent-soft` ground, an inset 2px `accent` edge on its left, weight 600 and an `accent` icon, and carries `aria-current`; the edge means the state does not rest on the tint alone.

The sidebar is `size-sidebar` (236px) wide. Below 760px it becomes a bottom bar with icons above short labels (`size-chart-text`); the current item's edge moves to the top. The foot of the sidebar holds the update card when there is one, the "Search or act" button that opens the command palette, and what is connected. Display preferences live in Settings.
''')

preview("AssistantBubble", "Assistant", 190, f'''
<div class="stack" style="max-width:420px">
  <div class="bubble from-user">Can I afford rent this month?</div>
  <div class="bubble from-assistant">Yes, but it will be tight. Rent (€1,180.00) leaves tomorrow and your balance drops to €230.50, below your €250.00 buffer, until your salary arrives in 3 days.</div>
  <div class="composer"><span>Ask about your money, mail or reminders</span><button class="send" aria-label="Send">{ICON["arrow"]}</button></div>
</div>''',
"The Ask Aide conversation: the user's message, Aide's reply, and the composer.",
'''
The user's messages sit right on an `accent` fill; Aide's sit left on `panel-2` with a `line` border. Replies are plain sentences with exact amounts and dates. When Aide performs an action from the chat, it appears under the reply as a `good` line with an icon ("Reminder added: …").

You provide the message text. The panel states honestly what is answering: a model, or a local summary when no model is configured.
''')

preview("BalanceChart", "Data", 300, '''
<section class="card chart" style="max-width:720px">
<svg viewBox="0 0 680 220" width="100%" role="img" aria-label="Balance for the last 30 days and projection for the next 30">
  <line class="grid" x1="56" x2="664" y1="18" y2="18"/><line class="grid" x1="56" x2="664" y1="64" y2="64"/><line class="grid" x1="56" x2="664" y1="110" y2="110"/><line class="grid" x1="56" x2="664" y1="156" y2="156"/><line class="axis" x1="56" x2="664" y1="192" y2="192"/>
  <text class="tick" x="46" y="22" text-anchor="end">€4,000</text><text class="tick" x="46" y="68" text-anchor="end">€3,000</text><text class="tick" x="46" y="114" text-anchor="end">€2,000</text><text class="tick" x="46" y="160" text-anchor="end">€1,000</text><text class="tick" x="46" y="196" text-anchor="end">€0</text>
  <text class="tick" x="56" y="212" text-anchor="middle">Oct 31</text><text class="tick" x="208" y="212" text-anchor="middle">Nov 15</text><text class="tick" x="360" y="212" text-anchor="middle">Today</text><text class="tick" x="512" y="212" text-anchor="middle">Dec 15</text><text class="tick" x="664" y="212" text-anchor="end">Dec 30</text>
  <line class="buffer" x1="56" x2="664" y1="181" y2="181"/><text class="tick" x="664" y="175" text-anchor="end">Safety buffer €250</text>
  <line class="axis" x1="360" x2="360" y1="18" y2="192"/>
  <path class="area" d="M56,130 L70,188 L86,50 L150,54 L220,62 L290,84 L330,108 L360,120 L360,192 L56,192 Z"/>
  <path class="line" d="M56,130 L70,188 L86,50 L150,54 L220,62 L290,84 L330,108 L360,120"/>
  <path class="line projected" d="M360,120 L378,182 L396,48 L470,62 L560,78 L664,92"/>
  <circle class="dot" cx="378" cy="182" r="4.5"/><circle class="dot" cx="396" cy="48" r="4.5"/>
  <text class="mark" x="406" y="44">Northwind Labs +€3,150</text><text class="mark" x="388" y="170">Belmont Property −€1,180</text>
</svg>
<div class="chart-key"><span><i class="key-line"></i>Actual</span><span><i class="key-line dashed"></i>Projected</span></div>
</section>''',
"Account balance over time: 30 days of history as a solid line, 30 days of projection as the same line dashed.",
'''
You provide a series of daily balances with a flag for projected days and the events on each day, the user's safety buffer, and a money formatter.

Rules: one y-axis starting at or below zero; history is a solid 2px `series` line with a faint area fill, the projection is the same line dashed; a vertical `axis` rule marks today; the safety buffer is a dotted `warning` line with a text label. Only events that shape the curve are labelled (the largest outflow and inflow), in `text-2` beside a dot. Hovering shows a crosshair and a readout with the date, balance, whether it is projected, and that day's events. The legend distinguishes actual from projected by line style, not colour.
''')

preview("BudgetBars", "Data", 240, '''
<section class="card" style="max-width:560px">
  <div class="legend"><span><i class="sw fixed"></i>Committed payments</span><span><i class="sw variable"></i>Day-to-day average</span></div>
  <div class="bars">
    <div class="bar-row"><span class="bar-label">Rent</span><span class="bar-track"><i class="seg fixed" style="width:100%"></i></span><span class="num">€1,180</span></div>
    <div class="bar-row"><span class="bar-label">Groceries</span><span class="bar-track"><i class="seg variable" style="width:41%"></i></span><span class="num">€480</span></div>
    <div class="bar-row"><span class="bar-label">Dining</span><span class="bar-track"><i class="seg variable" style="width:17%"></i></span><span class="num">€197</span></div>
    <div class="bar-row"><span class="bar-label">Transport</span><span class="bar-track"><i class="seg fixed" style="width:7.3%"></i><i class="seg variable" style="width:4%"></i></span><span class="num">€134</span></div>
    <div class="bar-row"><span class="bar-label">Subscriptions</span><span class="bar-track"><i class="seg fixed" style="width:5.5%"></i></span><span class="num">€65</span></div>
  </div>
</section>''',
"Estimated monthly spend by category, split into committed payments and the day-to-day average.",
'''
You provide, per category, the monthly estimate and how much of it is a committed recurring payment.

Rows are sorted by amount, largest first, and all bars share one scale. Each bar has up to two segments with a 2px gap: committed in `series`, day-to-day in `series-soft`, named in a legend above. The amount is written at the end of every row in `text`, so the chart can be read without the colours. Category labels are `text-2`.
''')

ICON.update({
 "search": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
 "chevron": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
 "pencil": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.2 6.8a2.8 2.8 0 0 0-4-4L3.8 16.2a2 2 0 0 0-.5.8l-1.3 4.4a.5.5 0 0 0 .6.6l4.4-1.3a2 2 0 0 0 .8-.5z"/></svg>',
 "trash": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
 "upload": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>',
})

preview("Table", "Data", 230, '''
<section class="card" style="max-width:720px">
<div class="table-wrap"><table class="table">
  <thead><tr><th>Date</th><th>Payee</th><th>Category</th><th class="end">Amount</th></tr></thead>
  <tbody>
    <tr><td class="num">Dec 9</td><td class="strong">Belmont Property Mgmt</td><td>Rent</td><td class="end num strong">−€1,180.00</td></tr>
    <tr class="selected"><td class="num">Dec 8</td><td class="strong">Monoprix</td><td>Groceries</td><td class="end num strong">−€46.80</td></tr>
    <tr class="flagged"><td class="num">Dec 7</td><td class="strong"><span class="pill critical">Flagged</span>CRYPTOVLT*ONLINE</td><td>Uncategorised</td><td class="end num strong">−€249.00</td></tr>
    <tr><td class="num">Dec 5</td><td class="strong">Northwind Labs Payroll</td><td>Income</td><td class="end num pos">+€3,150.00</td></tr>
  </tbody>
</table></div>
</section>''',
"Rows of records with the same columns: transactions, recurring payments, an import's preview.",
'''
Built on React Aria's `Table` (`components/ui/Table.tsx`: `Table`, `Column`, `Row`, `Cell`), so rows are reachable with the arrow keys and announced with their column names.

- Headers are `overline`: uppercase, `muted`, tracked. Cells are `small` in `text-2`; the payee and amounts are `text`.
- Amounts are right-aligned (`align="end"`) with tabular figures. Money in is `good` and starts with "+", so the sign carries the meaning without the colour.
- Hover is the `hover` wash; selected is `accent-soft` with the inset 2px `accent` edge on the first cell; a row an alert points at is `critical-soft` with a "Flagged" pill.
- Keyboard focus on a row or cell is an inset 2px `accent` ring.
- In a scroll box the header row sticks, on `panel`. Below 760px the transactions become a list of rows instead of a table.
- The table scrolls sideways inside its card rather than squeezing columns; long descriptions truncate with an ellipsis and keep the full text in the row's accessible name.

You provide the columns, the rows and a label for the table. Put the table last in a view (after the summary and what needs action).
''')

preview("Dialog", "Overlays", 520, f'''
<div class="stack">
<div class="scrim">
  <div class="dialog" role="dialog" aria-labelledby="d1">
    <h3 id="d1">Set today’s balance</h3>
    <p>Current account ••• 4417 came from a file without a balance. Type what your bank shows today; Aide works out the past from your transactions.</p>
    <div class="field" style="width:100%"><span class="label">Balance today</span><span class="input">1,820.00</span></div>
    <div class="dialog-actions"><button class="btn">Cancel</button><button class="btn primary">Save balance</button></div>
  </div>
</div>
<div class="scrim">
  <div class="dialog" role="alertdialog" aria-labelledby="d2">
    <h3 id="d2">Remove Visa ••• 4510?</h3>
    <p>Its 212 transactions, balances and alerts are deleted from Aide. This cannot be undone. Your statement files are not touched, so importing them again brings the account back.</p>
    <span class="checkbox"><span class="checkbox-box"></span>I understand the transactions are deleted</span>
    <div class="dialog-actions"><button class="btn">Keep the account</button><button class="btn danger" disabled>{ICON["trash"]} Remove account</button></div>
  </div>
</div>
</div>''',
"A modal question that needs an answer before anything happens, and the one confirmation Aide asks for.",
'''
Built on React Aria's `Modal` and `Dialog` (`components/ui/Dialog.tsx`): focus moves into the dialog and back when it closes, Escape and a click on the `scrim` close it, and the rest of the window is inert.

- `panel` ground, `line` border, `radius-2xl`, `shadow-overlay`, on a full-window `scrim`. Title in `title`, one sentence of description in `text-2`, the content, then the actions right-aligned with the safe choice first.
- Sizes: medium (560px) for a short form, large (620px) for a few choices with explanations, wide (980px) for a table (the import's column check). All are capped at the window width.
- It opens with `motion-panel` (a short lift and fade) and has no motion under reduced motion.

**Confirmation (`role="alertdialog"`)**: only for removing an account, the one action the core cannot undo (it asks for an explicit flag). The destructive button uses the `danger` look and stays disabled until the user ticks a checkbox that says what will be lost. Everything else applies at once and offers Undo in a toast instead of asking first.

You provide the title, the description, the content and the actions. A dialog never opens on its own: it answers something the user started.
''')

preview("Menu", "Overlays", 220, f'''
<div class="row" style="align-items:flex-start">
  <div class="popover" role="menu">
    <div class="menu-item focused" role="menuitem">{ICON["pencil"]} Rename</div>
    <div class="menu-item" role="menuitem">{ICON["wallet"]} Set today’s balance</div>
    <div class="menu-sep" role="separator"></div>
    <div class="menu-item danger" role="menuitem">{ICON["trash"]} Remove account…</div>
  </div>
</div>''',
"A short list of actions on one thing, opened from a button.",
'''
Built on React Aria's `MenuTrigger`, `Menu` and `Popover` (`components/ui/Menu.tsx`). The trigger is an icon button with an `aria-label` that names the thing ("Actions for Visa ••• 4510"); arrow keys move, typing jumps, Escape closes and returns focus.

- `panel-2` ground, `line` border, `radius-lg`, `shadow-overlay`, no scrim. Items are `small` in `text`, 34px tall, with an optional 15px Lucide icon in `muted`.
- The focused item has the `hover` wash (and a 2px `accent` ring when focus came from the keyboard).
- A destructive item is `critical` and ends with "…" when a confirmation follows. Separate it from the others with a separator.

You provide the items (label, icon, handler). Put the most common action first.
''')

preview("Select", "Inputs", 250, f'''
<div class="row" style="align-items:flex-start;gap:var(--space-6)">
  <div class="stack">
    <div class="field"><span class="label">Account</span><span class="input select-trigger">All accounts {ICON["chevron"]}</span></div>
    <div class="popover" role="listbox">
      <div class="menu-item selected" role="option">All accounts</div>
      <div class="menu-item focused" role="option">Current account ••• 4417</div>
      <div class="menu-item" role="option">Visa ••• 4510 <span class="hint">CAD</span></div>
    </div>
  </div>
  <div class="stack">
    <div class="field"><span class="label">Category</span><span class="input focused" style="min-width:220px">Gro<span class="placeholder">|</span></span></div>
    <div class="popover" role="listbox">
      <div class="menu-item focused" role="option">Groceries</div>
      <div class="menu-item" role="option">Create “Gro”</div>
    </div>
  </div>
</div>''',
"Pick one value from a list: a select for a short fixed list, a combo box when the list is long or can grow.",
'''
Built on React Aria's `Select` and `ComboBox` (`components/ui/Select.tsx`, `ComboBox.tsx`), with the listbox in a `Popover`.

- **Select**: a `size-control` button showing the current value and a chevron, with a visible or visually hidden label. Use it for a handful of fixed options (account filter, forecast horizon, display currency).
- **Combo box**: a text input that filters the list as the user types; it can offer to create the typed value. Use it for categories and merchants.
- Options are `small`, 34px tall. The selected option is `accent-soft` with the inset 2px `accent` edge; the focused one has the `hover` wash. An option may carry a `muted` hint on the right.
- The input's focus is its `accent` border plus the 2px ring. An empty result says so in one `muted` line.

You provide the label, the options and the current value. Every select has a label, visible or not.
''')

preview("Tooltip", "Overlays", 90, '''
<div class="row"><span class="tooltip" role="tooltip">Converted at the ECB rate of 10 Dec: 1 CAD = €0.6731</span></div>''',
"A short explanation of a control or figure, shown on hover and on keyboard focus.",
'''
Built on React Aria's `TooltipTrigger` and `Tooltip` (`components/ui/Tooltip.tsx`): it opens after a short delay on hover, at once on keyboard focus, and closes with Escape.

`panel-2` ground, `line-strong` border, `radius-lg`, `caption` text, at most 280px wide, with a small arrow towards the trigger. No scrim.

You provide one sentence. A tooltip adds detail; it never holds the only copy of something the user needs, and never holds an action. Icon-only buttons still carry an `aria-label`.
''')

preview("Toast", "Feedback", 90, f'''
<div class="row"><div class="toast" role="status"><span>Monoprix is now Groceries.</span><button class="btn small">Undo</button><button class="btn small ghost icon" aria-label="Close">{ICON["x"]}</button></div></div>''',
"What just changed, with Undo: Aide's answer to confirmation dialogs.",
'''
Built on React Aria's toast region (`components/ui/Toast.tsx`, queue in `toastStore.ts`; any module calls `showToast({ message, undo })`).

- Bottom centre, above the Ask button (and above the bottom bar below 760px). `panel-2` ground, `line-strong` border, `radius-lg`, `shadow-overlay`, `small` text. At most three at once, newest at the bottom.
- It stays 8 seconds, long enough to read and reach Undo from the keyboard (WCAG asks for at least 5). Hovering or focusing it pauses the timer. F6 moves focus to the region.
- Undo is a small default button; Close is a small ghost icon button with an `aria-label`.

You provide the sentence (what is now true, in the past or present tense: "Monoprix is now Groceries.") and, where the core can take it back, the undo function. Do not state a count you cannot guarantee. A toast never carries an error that needs action: that is an alert or a field error.
''')

preview("Skeleton", "Feedback", 170, '''
<section class="card" style="max-width:420px" aria-busy="true" aria-label="Loading accounts">
  <div class="skeleton-group">
    <span class="skeleton" style="width:40%"></span>
    <span class="skeleton figure" style="width:55%"></span>
    <span class="skeleton" style="width:80%"></span>
    <span class="skeleton block"></span>
  </div>
</section>''',
"The grey shape of what is loading, in place of a spinner.",
'''
`components/ui/Skeleton.tsx`: `Skeleton` with a shape (`text`, `figure`, `block`) and a width, inside a `SkeletonGroup` that carries `aria-busy` and a label for screen readers.

- `panel-2` fill: text lines are 12px pills, figures 26px with `radius-md`, blocks (a chart) with `radius-lg`. No shimmer animation.
- Draw the shapes of the real content at its real size, so nothing jumps when the data arrives. The first-launch page reuses the same shapes to show what will appear after an import.

You provide the shapes. Show a skeleton only for content the user is waiting for; a refresh in the background keeps the old content and dims it (`.is-stale`).
''')

preview("CommandPalette", "Navigation", 380, f'''
<div class="scrim">
<div class="palette" role="dialog" aria-label="Command palette">
  <div class="palette-search">{ICON["search"]}<span>acc</span></div>
  <div class="palette-list" role="listbox">
    <div class="palette-title">Actions</div>
    <div class="palette-item focused" role="option">{ICON["wallet"]}<span>Add a balance to Current account ••• 4417</span><kbd>Enter</kbd></div>
    <div class="palette-item" role="option">{ICON["upload"]}<span>Import a statement…</span></div>
    <div class="palette-title">Go to</div>
    <div class="palette-item" role="option">{ICON["grid"]}<span>Accounts</span><span class="hint">Money</span></div>
  </div>
  <div class="palette-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span></div>
</div>
</div>''',
"Ctrl/Cmd K: go anywhere and run any action from the keyboard.",
'''
`components/CommandPalette.tsx`, a React Aria `Dialog` with a `SearchField` and a `ListBox` in sections (Actions, Go to, Preferences). It opens with Ctrl/Cmd K from anywhere and from the "Search or act" button at the foot of the sidebar (a floating icon button below 760px).

- 640px wide on a `scrim`, `panel` ground, `radius-2xl`. The search field uses the `large` text style. Section titles are `overline`.
- The focused item is `accent-soft` with the inset 2px `accent` edge and an `accent` icon, and shows its key hint. Items may carry a `muted` hint (the view they belong to) that truncates first.
- An empty result says what to try. The key legend at the foot is hidden below 760px.

You provide the commands: label, icon, section, keywords for matching, and the handler. Commands act, they do not only navigate: import a file, add a balance, switch theme or language.
''')

preview("DropTarget", "Inputs", 230, f'''
<div class="drop"><div class="drop-frame"><div><div class="drop-title">Drop to import this file</div><p class="drop-body">OFX, QFX, CAMT.053, QIF and CSV. Nothing leaves this computer. Files already imported are recognised, so overlapping periods are safe.</p></div></div></div>''',
"The whole window accepts a statement file while one is dragged over it.",
'''
`components/import/DropTarget.tsx`, mounted once by the import provider. It appears only while files are dragged over the window and disappears on drop or when the drag leaves.

- A wash of `bg` over the window, then a frame inset `space-4` (`space-2` below 760px): 2px dashed `accent` border, `accent-soft` ground, `radius-xl`. The title uses `figure-sm`; the body names the formats and says the file stays on the computer.
- It is not the only way in: the "Import a statement" button, the empty state's "Choose a file" and the palette open the file picker, so the keyboard path is complete.

You provide nothing: the text counts the dragged files ("Drop to import these 2 files").
''')

preview("Segmented", "Inputs", 70, '''
<div class="segmented" role="radiogroup" aria-label="Theme"><button class="segment on" role="radio" aria-checked="true">Dark</button><button class="segment" role="radio" aria-checked="false">Light</button><button class="segment" role="radio" aria-checked="false">System</button></div>''',
"Two to four mutually exclusive options shown side by side.",
'''
Built on React Aria's `RadioGroup` (`components/ui/Segmented.tsx`), so arrow keys move the choice and the group has a label.

`panel-2` track, `radius-md`; segments are 28px, `small` at weight 600. The selected segment is raised on `panel` with a 1px `line-strong` ring, `shadow-card` and `text` colour. In the dark theme `panel` is darker than `panel-2`, so the ring is what marks the choice: without it the state rested on a faint tint.

You provide a label and the options. Use it for short labels (theme, language, the scope of a category change). For longer options with explanations use a choice group; for more than four, a select.
''')

preview("ChoiceGroup", "Inputs", 200, '''
<div class="choices" role="radiogroup" aria-label="Which account is this file for?">
  <label class="choice on"><span class="choice-mark"></span><span class="choice-text"><strong>Current account ••• 4417</strong><span>Last data Dec 9 · follows on from this file</span></span></label>
  <label class="choice"><span class="choice-mark"></span><span class="choice-text"><strong>A new account</strong><span>Aide creates it from this file</span></span></label>
</div>''',
"A radio group of cards, each option with a line of explanation.",
'''
Built on React Aria's `RadioGroup` (`components/ui/ChoiceGroup.tsx`). Used for the import's questions (which account, which currency, which date order) and the first-launch choices.

- Each option is a framed row: radio mark, a `body-strong` label, an optional `text-2` detail, an optional aside on the right. Selected is an `accent` border on `accent-soft` and a filled mark, so it does not rely on colour alone.
- Layouts: `row` (options wrap side by side, full width each below 760px) and `column`. An option can reveal extra fields under it when selected.

You provide the legend (a question), the options and the value.
''')

preview("Checkbox", "Inputs", 80, f'''
<div class="row" style="gap:var(--space-6)">
  <span class="checkbox on"><span class="checkbox-box">{ICON["check"]}</span>I understand the transactions are deleted</span>
    <span class="switch on"><span class="switch-track"><span class="switch-thumb"></span></span>Also watch Downloads</span>
</div>''',
"Checkbox for a statement the user agrees to or an option in a form; switch for a setting that applies at once.",
'''
Built on React Aria's `Checkbox` and `Switch` (`components/ui/Checkbox.tsx`, `Switch.tsx`); the label is part of the hit area.

- Checkbox: 18px box, `line-strong` border; checked is an `accent` fill with a check mark in `accent-ink`.
- Switch: 36 by 20px track; on is an `accent` track with the thumb moved right in `accent-ink`. The thumb's position, not only its colour, shows the state.
- Keyboard focus rings the box or track in 2px `accent`. Disabled drops to 45% opacity.

You provide the label, in the affirmative ("Also watch Downloads"). A switch applies immediately; a checkbox waits for the form's button.
''')

preview("UpdateCard", "Feedback", 170, '''
<section class="update-card" aria-labelledby="u1">
  <div class="update-head"><span class="update-dot"></span><strong id="u1">Aide 0.3.0 is ready</strong></div>
  <p>Downloaded and checked. Installs when you restart; your data stays.</p>
  <button class="btn primary">Update and restart</button>
  <button class="btn small ghost">What’s new</button>
</section>''',
"Tells the user a new version is downloaded, verified and waiting for them.",
'''
`components/UpdateCard.tsx`, at the foot of the sidebar (and above the view below 760px). It is the only part of the updater the user sees: checks, downloads and failures are never shown. It enters with `motion-panel`.

- `panel` ground, `line` border, `radius-lg`. A small `accent` dot, the title in `small` weight 600, one `caption` sentence, a full-width primary "Update and restart", and a ghost link to the release notes.
- Nothing installs until the user presses the button; never on quit. After pressing it, the card becomes one line ("Closing the importer and the database, then restarting…") with `role="status"`.

You provide the version and the notes link.
''')

preview("EmptyState", "Surfaces", 330, f'''
<section class="card empty-card">
  <h3>Import your first statement</h3>
  <p>Nothing imported yet. One statement file from your bank is enough to see your balance, what comes back every month, and where the next 30 days are heading.</p>
  <div class="empty-drop">
    <strong>Drop a file here, or anywhere on the window</strong>
    <p>OFX, QFX, CAMT.053, QIF or CSV, as your bank’s website exports them. The file stays on this computer.</p>
    <button class="btn primary">{ICON["upload"]} Choose a file</button>
  </div>
</section>''',
"What a view will show and how to get the first item in, when there is nothing yet.",
'''
`components/money/EmptyMoney.tsx` (Money, first launch) and the start block on Today. The pattern applies to any view or card with nothing to show.

- Say what will appear and the single next step, with the button that takes it. On first launch: a card with a dashed `line-strong` drop zone and "Choose a file", numbered steps for getting a file from a bank, a second card offering sample data, then the skeleton shapes of what the view will hold after the import.
- A card with nothing to show keeps its heading and says so in one `muted` sentence ("No recurring payments found yet.").
- Never a blank area, never an illustration.

You provide the sentence and the action.
''')

w("components/Cover/preview.html", f'''<!-- @dsCard height=288 -->
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Aide</title>
{FONTS}
<style>
  html, body {{ margin:0; height:100%; }}
  body {{ background:var(--bg); color:var(--text); font-family:var(--font-sans); overflow:hidden; }}
  .cover {{ position:relative; height:288px; overflow:hidden; }}
  .art {{ position:absolute; top:0; left:480px; width:480px; height:288px; overflow:hidden; }}
  .art svg {{ display:block; }}
  .accent {{ fill:var(--accent); }}
  .series {{ fill:var(--series); }}
  .good {{ fill:var(--good); }}
  .warning {{ fill:var(--warning); }}
  .deep {{ fill:var(--panel-2); stroke:var(--line-strong); stroke-width:1; }}
  .blk {{ rx:var(--radius-xl); }}
  .sm {{ rx:var(--radius-md); }}
  .dot {{ fill:var(--accent-ink); }}
  .dot.out {{ fill:var(--accent); }}
  .words {{ position:absolute; left:var(--space-9); bottom:var(--space-9); max-width:440px; }}
  .name {{ margin:0; font-family:var(--font-display); font-size:120px; line-height:.9; font-weight:600; letter-spacing:-.04em; color:var(--text); }}
  .tag {{ margin:var(--space-3) 0 0 6px; font-size:14px; line-height:20px; color:var(--muted); }}
</style>
</head>
<body>
<div class="cover">
<div class="art" aria-hidden="true">
<svg viewBox="0 0 480 288" width="480" height="288">
<!--
  blocks      accent 216×216 (the one brand hue, largest) · panel-2 144×252 slab bleeding off the top · series 96×96 (the data hue) · good 96×36 and warning 36×36 (state colours, kept small)
  arrangement one accent square with satellites on a shared bottom line space-9 above the edge, space-5 gutters, the slab bleeding off the top edge
  pattern     a dot grid at a space-9 pitch on the accent square, from "see in ten seconds what needs attention": a calendar-month of days, with the last row running on past the block onto the ground as the days still to come
  scales      sides are multiples of space-9 (36px); gutters space-5 (18px); dot pitch space-9, dot radius space-1; corners radius-xl, small blocks radius-md
-->
<rect class="accent blk" x="0" y="36" width="216" height="216" rx="16"/>
<rect class="deep blk" x="234" y="-16" width="144" height="268" rx="16"/>
<rect class="series blk" x="396" y="48" width="96" height="96" rx="16"/>
<rect class="good sm" x="396" y="162" width="96" height="36" rx="10"/>
<rect class="warning sm" x="396" y="216" width="36" height="36" rx="10"/>
<g class="dot">
{"".join(f'<circle cx="{36+36*cx}" cy="{72+36*cy}" r="4"/>' for cy in range(5) for cx in range(5))}
</g>
<g class="dot out">
<circle cx="270" cy="216" r="4"/><circle cx="306" cy="216" r="4"/><circle cx="342" cy="216" r="4"/>
</g>
</svg>
</div>
<div class="words">
<p class="name">Aide</p>
<p class="tag">A personal secretary that runs on your own computer.</p>
</div>
</div>
</body>
</html>
''')

now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
index = {"v": 3, "layout": "files", "createdOnFiles": {"v": 1, "at": now}, "title": "Aide", "namespace": "Aide",
         "libraries": [], "sections": {}, "groups": [], "assetGroups": {}, "blobs": {}, "docs": {"sections": []},
         "lastChange": {"by": "Claude", "at": now, "via": "Claude Code", "note": "Stage 3: the touch size; MailRow with groups and reasons; Tabs, MailReader, ReasonBanner, LinkList, AttachmentRow, MailboxRow, ProgressBar, ProviderChoice, SwitchCard, RuleRow and ImportRow; rules on reasons, on what someone else wrote, on undo and confirmation, and on a list with a reader."}}
w("design-system.json", json.dumps(index, indent=1) + "\n")
print("ok")
