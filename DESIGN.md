# Design language

The look of the `visual-uplift` branch: a clean devtool in the spirit of Vercel and Linear, with no GitHub
look. Geist for text, Geist Mono for code, Radix Colors for colour, Gravity UI for icons, and Emil Kowalski's
rules for motion. Everything below is in `src/ui/styles.css` unless a file is named.

## Character

Quiet and near-monochrome: ink on white (light) or on dark grey (dark), grey for everything secondary,
yellow only for what is being discussed. Surfaces are told apart by a fill or a translucent edge, not by
heavy borders. Radii run parallel. Motion only where it explains a change, never on the keyboard.

## Colour

**Scales.** Radix Colors (gray, amber, grass, red, violet, orange, blue), written in OKLCH. Steps keep
Radix's roles: 1–2 backgrounds, 3–5 component fills, 6–8 borders, 9–10 solid colours, 11–12 text. The
token blocks at the top of `styles.css` name the step each token takes.

**Contrast is measured with APCA**, not WCAG. Where a Radix colour falls short, only its lightness moves
(hue kept) until it reaches the target on every surface it sits on:

| Text | Target (Lc) |
|---|---|
| Body text (`--fg`) | 90 |
| Secondary text and coloured labels (`--fg-muted`, `--attention`, `--success`, `--danger`, `--done`) | 60 |
| Line numbers | 45 |
| Code tokens (light / dark) | 60 or more on the page and on added and removed lines |

Borders follow Radix's steps rather than APCA: for hairlines in the dark theme APCA reads near zero.

**Light and dark.**
- Light: white page (`--bg`), gray 2 for subtle surfaces, gray 5 borders, gray 12 ink.
- Dark: the page is gray 2 (one step up from Radix's darkest), surfaces gray 3, borders gray 6.
- Buttons in the dark theme are raised above the page (gray 6, as the active segment); the tracks of
  segmented controls are sunk a step below it (`--track`), with a 1px translucent edge.
- Translucent edges (`--ring`, `--ring-strong`): black at 8–16% in light, white at 10–20% in dark. They
  darken or light whatever they lie on, so an edge over the yellow head of a card reads as a darker yellow.

**Meaning.**
- Yellow (amber) is for what is being discussed: commented passages, the head of a comment card, the
  line numbers of the thread under the pointer.
- Added and removed lines: grass and red. Light lines take step 3 (gutter step 4); dark lines take the
  solid colour (step 9) over the page at 12% (gutter 20%), since Radix's dark steps are too strong under code.
- Keyboard focus and where the keyboard has taken the reader (`--focus`) are the ink colour.

**Syntax highlighting.** GitHub's Primer themes, `github-light-default` and `github-dark-default`
(`src/core/highlight.ts`). In the dark one the two token colours under Lc 60 (comments and keywords) are
lightened in `src/core/syntaxColors.ts`; check them again if the line backgrounds change.

## Typography

Geist Sans for UI, Geist Mono for code, bundled in `src/ui/fonts` (mex runs on localhost and must not need a
font CDN). Sizes follow Geist's scale:

| Size / line | Use |
|---|---|
| 12 / 16 | counts, meta, badges, author lines, kbd |
| 13 | toolbars, menus, the conversations list, chips, toasts |
| 14 / 20 | body, dialogs, the file tree; the diff (Geist Mono) and the comments beside it |
| 16 / 24 | reading on the Review and Decisions pages: explanations, decisions, comments in the margin |
| 16 / 24, 600 | headings inside prose and in a quoted plan (none outranks the question above it) |
| 20 / 26, 24 / 32, 600 | aspect card titles, page titles |

- 12px is the floor. Three weights: 400 text, 500 interactive and labels, 600 headings.
- Hierarchy inside a component comes from weight and tone (`--fg` vs `--fg-muted`), not from more sizes.
- Text of different sizes on one line stands on one baseline: the larger text sets the line (for example
  14/20), the smaller sits inside it on a shorter line (12/16), aligned by baseline. The heads of comment
  cards are built this way and are 36px tall.
- `tabular-nums` on counts, stats and the change counter. Code ligatures are off.

## Shape and space

- Radii: 6 (`--radius-sm`) for small controls, 8 (`--radius`) for inner surfaces, 12 (`--radius-lg`) for
  cards and floating surfaces. What sits inside a surface takes its radius less the inset (12 outside,
  4px in, 8 inside), so the curves run parallel.
- A box clips its own content to its corners (`overflow: clip`): its children stay square and never poke
  out, and a sticky file header stays square when it sticks.
- Hairlines between messages stop 12px short of the card's sides; menu rows are inset 4px and light up as
  rounded plates, with one hairline between groups.
- Floating surfaces: a translucent ring and a soft shadow (`--shadow-menu`, `--shadow-modal`), plus a faint
  lit rim in the dark theme. Dark bars (selection actions, toasts) get a white 8% rim.
- Focus: `outline: 2px solid var(--focus)`, offset 2px, following the element's corners; inside a box
  that clips, the ring is drawn inside the element.
- No thick coloured bars on the edge of a card. Change bars on diff lines are 2px (3px for the viewed and
  current-change marks) and stop where the box's corner begins.

## Comment cards

One card for every thread: in the margin of the Review and Decisions pages, and set on the code column in
a diff (`InlineCard` in `src/ui/components/Diff.tsx`), its text lined up with the code's. A yellow head
names what the thread is on (the quoted passage, or "Lines 23–27") with a summary
("5 messages · 1 requested change · waiting") and a chevron; the thread below. A requested change and the
reply box sit 4px in at 8px corners. Clicking the head folds the card to the head, where the first
message (or the summary) then shows.

## Hidden comments

"Hide all comments" (the toolbar's last button, pressed while they are hidden) folds every thread of a
diff to an avatar of whoever started it: Gravity UI's `face-robot` in violet (`--done`, as the agent's name
in a thread) for the agent, `person` in grey (`--fg-muted`) for the reviewer; the same icon starts the head
of an open card. In the gutter of the thread's last line (the marker column of the unified view, the
numbers of its side in the split one) the icon lies on an 18px round plate of the page with a translucent
edge (`--ring-strong`), several on a line overlapping by 8px; a file's threads as a whole fold into a row
under its header. Hover grows an avatar a little.

## Side panel

A page with a comment margin has two columns: the text, and a side panel that holds the comment cards.
On a question page a file opened from the text takes the panel in place of the cards
(`FilePane` in `src/ui/components/FilePane.tsx`); the text keeps its width whatever the panel holds.
At 1180px and narrower the panel goes under the text. A file there is stacked with the text as an
accordion: one of the two is folded to a bar (`.panel-bar`) that unfolds it, the text's at the top and
the file's header stuck to the bottom of the window.

## Question tabs

Each question page has a tab after the fixed ones, with a spinner while it is written. When the tabs
do not fit the bar they all become one select, "Questions · N", styled as the round picker and filled
like an active tab when one of the pages is open.

## Guide

When a guide was asked for, the Code page's toolbar starts with a segmented Files | Guide; Guide is
disabled until the guide is saved, with a spinner while the agent writes it, and Changes | Whole file is
disabled in the guide.

A step on the page is "Step N" (12/16, secondary tone) and its title (16/24, 600) on one baseline, its
sentence or two under them at 14/20 in the secondary tone, no wider than 760px; then its parts, each a
file box whose header names its lines after the path ("lines 11–21", 12px, secondary tone). The parts the
guide leaves out come last, under "Not in the guide" in the secondary tone. In the sidebar the steps are
rows of the file tree: the number, the title cut with an ellipsis, the step's `+/−` in Geist Mono and its
viewed parts ("2/5"); a viewed step is struck through as a viewed file is, the current one filled.

## Summary lists, tables and diagrams

An item of a summary list (a compromise, a change with a wide blast radius) has its title on a line of its
own at 500, the text under it, and its likelihood as a dot and a label (red for Likely, orange for Possible,
grey for Unlikely) before the explanation in the secondary tone. No bullets. Tables in an explanation are
14/20 with 12px column heads in the secondary tone and hairlines between rows, no outer border.

Diagrams (a `mermaid` block, drawn by `src/ui/diagrams.ts`) take the page's colours: subtle fills, grey
borders, lines in the secondary tone, Geist at 14px, flat with no shadows. They are redrawn when the theme
changes. Mermaid is loaded only on a page that has a diagram.

## Finish review

The one loud control, since it is pressed once per review: a pink jelly (`.finish-button`), the same in both
themes and outside the Radix scales. A pastel body lit white from the top and right, its own deeper pink at the
left and bottom (inset shadows), a square-ish start (8px) and a round end, a 600 label (Lc 72) and the arrow at
the end on a halo of the body's pink. Hover lifts it a little; a press scales it like any button.

## Icons

Gravity UI (MIT), copied as paths into `src/ui/icons.tsx`, 16px, filled. No text glyphs as icons (×, ✓,
▸, ↕); arrows in running text and file renames stay text.

## Motion

Strong ease-out (`--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`) for everything that enters, leaves or
resizes. Durations stay under 300ms.

- **Slides** (`src/ui/slide.ts`): a file's code and a comment card's thread open and close by height, only
  as far as the window shows (200ms for files; 150–250ms by distance for cards). A card's thread fades into
  its yellow head as it closes, so the card shrinks into the head as one shape; the quote in the head goes
  from three lines to one in the same frames, and the cards below move with it.
- **Dialogs** come in over 200ms and fade out over 150ms.
- **Lines brought in by an expand** fade in (200ms); rows never grow.
- **Hover and colour**: 120–150ms.
- **No motion on keyboard actions** (j/k, x, b and the rest are pressed all day): a key ends any slide at
  once and acts on the page as it will be. The keyboard's marks (current change, the collapsed file it
  stopped at) show only while the keyboard moves, and a click hides them.
- `prefers-reduced-motion: reduce`: slides and fades are skipped; the "Agent is thinking" shimmer stays still.
