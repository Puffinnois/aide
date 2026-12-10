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
    {"name": "space-9", "value": "36px", "usage": "Page padding on desktop."},
  ]},
  "radius": {"tokens": [
    {"name": "radius-sm", "value": "8px", "usage": "Small buttons, icon buttons, focus outlines."},
    {"name": "radius-md", "value": "10px", "usage": "Buttons, nav items, icon tiles, inputs."},
    {"name": "radius-lg", "value": "12px", "usage": "List rows, tooltips, nested blocks."},
    {"name": "radius-xl", "value": "16px", "usage": "Cards and stat tiles."},
    {"name": "radius-2xl", "value": "20px", "usage": "The assistant panel and other overlays."},
    {"name": "radius-pill", "value": "999px", "usage": "Pills, chips, count badges, the Ask button."},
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

## Layout

- Desktop: a 236px sidebar and a content column capped at 1180px with `space-9` padding. Cards sit in a grid with `space-5` gaps.
- Each view opens with the summary (a sentence, or stat tiles), then what needs action, then detail. Tables come last.
- Cards use `radius-xl`, a `line` border and `shadow-card`. Do not nest a card in a card: nested blocks use `panel-2` or `accent-soft` with `radius-lg`.
- Below 1020px grids collapse to one column. Below 760px the sidebar becomes a bottom bar and the side gutter is `space-4`.
- Lists are rows separated by `line`, not boxes. A row is: leading mark, text that can shrink, trailing value or time.

## States and motion

- Hover is a `hover` wash. Selected is `accent-soft` with an inset 2px `accent` edge on rows.
- Focus is a solid 2px `accent` outline, offset 2px, on every interactive element.
- Handled or completed items stay visible at reduced emphasis; they do not vanish.
- Motion is short and functional: 150ms for hover and press, about 300ms for the assistant panel and for a view entering. Honour `prefers-reduced-motion` by removing all of it.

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

.btn { display: inline-flex; align-items: center; gap: 7px; padding: 8px 13px; border-radius: var(--radius-md); background: var(--panel-2); border: 1px solid var(--line); font-weight: 550; font-size: 13.5px; }
.btn:hover { border-color: var(--line-strong); }
.btn.small { padding: 5px 10px; font-size: 12.5px; border-radius: var(--radius-sm); }
.btn.ghost { background: transparent; color: var(--text-2); }
.btn.primary { background: var(--accent); border-color: transparent; color: var(--accent-ink); }
.btn.active { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.btn[disabled] { opacity: 0.45; cursor: default; }
.btn svg { width: 14px; height: 14px; }

.pill { display: inline-block; font-size: 11px; font-weight: 650; padding: 1px 7px; border-radius: var(--radius-pill); }
.pill.critical { background: var(--critical-soft); color: var(--critical); }
.pill.warning { background: var(--warning-soft); color: var(--warning); }
.pill.info { background: var(--hover); color: var(--text-2); }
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
.mail-row.handled { opacity: 0.55; }
.avatar { display: grid; place-items: center; flex: none; width: 34px; height: 34px; border-radius: 50%; color: #ffffff; font-size: 12px; font-weight: 650; }
.mail-main { display: flex; flex-direction: column; min-width: 0; flex: 1; gap: 1px; }
.mail-top { display: flex; justify-content: space-between; gap: 10px; }
.mail-top strong { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mail-top time { color: var(--muted); font-size: 12px; white-space: nowrap; }
.mail-subject { font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mail-summary { color: var(--muted); font-size: 13px; }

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

.side { width: 236px; display: flex; flex-direction: column; gap: 22px; padding: 20px 14px; background: var(--side); border: 1px solid var(--line); border-radius: var(--radius-xl); }
.brand { display: flex; align-items: center; gap: 10px; padding: 2px 8px; font-weight: 650; font-size: 16px; letter-spacing: -0.01em; }
.logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--radius-md); background: var(--accent); color: var(--accent-ink); font-weight: 750; font-size: 15px; }
.nav { display: flex; flex-direction: column; gap: 2px; }
.nav button { display: flex; align-items: center; gap: 11px; padding: 9px 10px; border: 0; background: none; border-radius: var(--radius-md); color: var(--text-2); font-weight: 500; text-align: left; }
.nav button span { flex: 1; }
.nav button svg { width: 17px; height: 17px; }
.nav button.on { background: var(--accent-soft); color: var(--text); }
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
</div>''',
"A labelled action. Four looks: primary, default, ghost and active, in two sizes.",
'''
- **Primary** (`.btn.primary`): the one action a card recommends. At most one per card or row group.
- **Default** (`.btn`): every other action.
- **Ghost** (`.btn.ghost`): low-stakes or dismissive actions next to a stronger one.
- **Active** (`.btn.active`): a toggle that is currently on.
- **Small** (`.btn.small`): inside rows, alerts and the email recap.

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

preview("MailRow", "Lists", 232, '''
<section class="card" style="padding:0;overflow:hidden;max-width:440px">
  <button class="mail-row" style="border-top:0"><span class="avatar" style="background:#5b3a78">AI</span><span class="mail-main"><span class="mail-top"><strong>Aegis Insurance</strong><time>3h ago</time></span><span class="mail-subject">Payment unsuccessful: action needed</span><span class="mail-summary">Your home insurance premium failed to go through.</span></span></button>
  <button class="mail-row selected"><span class="avatar" style="background:#7a3b3b">CR</span><span class="mail-main"><span class="mail-top"><strong>Camille Roy</strong><time>5h ago</time></span><span class="mail-subject">Two documents missing for your tax return</span><span class="mail-summary">Your accountant needs two documents by Friday.</span></span></button>
  <button class="mail-row handled"><span class="avatar" style="background:#2f6b3a">LM</span><span class="mail-main"><span class="mail-top"><strong>Léa Martin</strong><time>7h ago</time></span><span class="mail-subject">Dinner Saturday?</span><span class="mail-summary">Invitation for Saturday at 19:30.</span></span></button>
</section>''',
"An email in a list: who, when, the subject, and Aide's one-line recap.",
'''
You provide the sender name, a relative time, the subject and the recap. The avatar shows the sender's initials on a colour derived from their name (white text; keep the fill dark enough for 4.5:1).

States: default, selected (`accent-soft` with an inset `accent` edge) and handled (reduced emphasis, still listed). Sender and subject stay on one line and truncate; the recap may wrap to two lines. The whole row is one button that opens the email.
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
You provide the views (icon, name, count of items needing attention) and which one is current. Counts show open items only and disappear at zero. The current item has an `accent-soft` ground and an `accent` icon, and carries `aria-current`.

Below 760px the sidebar becomes a bottom bar with icons above short labels. The foot of the sidebar holds the Sources card (what is connected) and display preferences.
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
         "lastChange": {"by": "Claude", "at": now, "via": "Claude Code", "note": "First version, built from the stage 0 prototype styles."}}
w("design-system.json", json.dumps(index, indent=1) + "\n")
print("ok")
