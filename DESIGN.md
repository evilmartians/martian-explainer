# Design language

The visual direction for the `visual-uplift` branch: a clean devtool in the spirit of Vercel and
Linear, with no GitHub look. Typography follows Geist's own scale. Motion and restraint come from
the portfolio site (`~/Developer/portfolio/src/styles/global.css`); its reading sizes do not apply here.

> Colour, shape and the GitHub-to-neutral changes below still describe the portfolio direction and
> will be revised toward Vercel/Linear next.

## Character

Quiet, monochrome, soft. Ink on white, grey for everything secondary, one warm accent used
sparingly. No borders where a hairline shadow or a fill will do. Pills and circles for
controls, generous radii (squircles where supported) for surfaces. Motion is springy but
calm, and every piece of it has a reason.

## Color

Neutral, near-monochrome. Secondary information is *grey text*, not smaller text or a colour.

| Token | Light | Use |
|---|---|---|
| `--bg` | `#ffffff` | page |
| `--ink` | `#111111` | primary text, solid buttons, selection, focus ring |
| `--muted` | `#757575` | secondary text, inactive nav, captions |
| `--line` | `rgb(0 0 0 / 0.09)` | hairlines, row dividers, quote rules |
| `--fill` | `rgb(0 0 0 / 0.05)` | button/pill backgrounds, active nav item |
| `--fill-hover` | `rgb(0 0 0 / 0.09)` | hover on filled controls |
| `--card` | `#f4f4f4` | cards, panels, media placeholders |
| `--accent` | `#f0652a` | warm orange, **rare**: badges, one key highlight. Not links. |

- Surfaces separate by fill (`--card`) or an inset hairline `inset 0 0 0 1px rgb(0 0 0 / 0.06)`,
  not by solid borders.
- `::selection` is inverted: ink background, white text.
- Solid primary button: ink background, `#333` on hover.
- Dark: the portfolio has no dark theme, only a black "Lab" section (`#000` ground, `#f5f5f5` text,
  `#161616` cards, `inset 0 0 0 1px rgb(255 255 255 / 0.06)` hairlines). mex keeps its dark mode, so
  dark tokens are derived from that: near-black ground, the same alpha-based `--line`/`--fill` in white.
- Diff and status colours (add/del, success/danger/attention) stay functional. Soften them toward the
  neutral palette, but they must keep reading as add/remove at a glance.

## Typography

Geist Sans for UI, Geist Mono for code. Bundle the woff2 files locally (the `geist` npm package):
mex runs on localhost and must not depend on a font CDN.
Fallbacks: `'Geist', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif` and
`'Geist Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace`.

**No size goes up across the board.** mex already has two tiers: 12–13px chrome and 16px reading
(explanations, comments, and the diff itself). The work is to snap the eleven sizes in use today
(10, 11, 12, 13, 14, 15, 16, 18, 26px and `inherit`) onto Geist's own scale, which Vercel uses for
its dashboard. Values below are from vercel.com/geist/typography.

### The scale

| Token | Size / line | Weight | Tracking | Geist name | Use in mex |
|---|---|---|---|---|---|
| `--t-meta` | 12 / 16 | 400 | 0 | label-12 | counts, timestamps, tree meta, badges, kbd, author lines |
| `--t-meta-mono` | 12 / 16 | 400 | 0 | label-12-mono | file paths in headers, line refs, SHAs |
| `--t-ui` | 13 / 18 | 400 | 0 | copy-13 | tree rows, thread list, toolbars, chips, toasts, menus |
| `--t-button` | 13 / 16 | 500 | 0 | (button-12/14 between) | buttons, tabs, the round picker |
| `--t-body` | 14 / 20 | 400 | 0 | copy-14 | default `body`, dialogs, sidebar text, composer in the Code tab |
| `--t-read` | 16 / 24 | 400 | 0 | copy-16 | explanation prose, comments, decisions, composer on Review |
| `--t-code` | 14 / 20 mono | 400 | 0 | copy-14-mono | the diff and code in comments (was 16/24) |
| `--t-h3` | 14 / 20 | 600 | -0.28px | heading-14 | small section titles, thread group titles |
| `--t-h2` | 16 / 24 | 600 | -0.32px | heading-16 | card titles, modal titles, file headers |
| `--t-h2-review` | 20 / 26 | 600 | -0.4px | heading-20 | aspect card titles on Review (was 18) |
| `--t-h1` | 24 / 32 | 600 | -0.96px | heading-24 | page titles: aspect page, decisions (was 26) |

Rules:
- **12px is the floor.** The 10px tree status and 11px badges/kbd/tree meta go to 12px; small labels
  get weight 500 instead of a smaller size if they need to stand apart.
- **Three weights only:** 400 text, 500 interactive (buttons, tabs, active nav), 600 headings and
  emphasis. The one 700 goes to 600.
- **Tracking:** zero at 16px and below for copy and labels; Geist's headings carry their own
  negative tracking (≈ -2% at 14–16px, -4% at 24px). Never tighten mono.
- Hierarchy in chrome comes from **colour** (`--fg` vs `--fg-muted`) and **weight**, not size.
- `font-variant-numeric: tabular-nums` on counts, line numbers, `+12 −4` stats, progress.
- `text-wrap: pretty` on prose, `balance` on titles.

### The Review screen gets one step more room

Decisions and the conversation with the agent are read and written, not scanned, so they sit on
`--t-read` (16/24) instead of today's mix of 15px and 16px/1.6:
- decision question 15px/600 → 16/24 600; answer and field prose 15px → 16/24
- aspect titles 18 → 20/26 (`--t-h2-review`), page titles 26 → 24/32
- paragraph rhythm: 16/24 with `margin: 0 0 12px` reads tighter than 1.6 line height and matches
  Geist's copy-16; keep the measure under ~72ch.

### Code

**Decided: the Code tab moves to 14/20**, like Linear and Vercel. The diff goes 16/24 → 14/20 Geist Mono, and
comments in the Code tab follow it (14/20 Geist Sans), so the code and the conversation beside it
stay one size. That drops the earlier "code reads like prose" rule (`.diff-table` and `.thread`
in `styles.css` say so in comments; update those comments). Geist Mono's advance width (≈0.6em) is
close to SF Mono and Menlo; at 14px about 115 columns fit where 100 did at 16px.
Code blocks inside Review-screen prose stay at the prose size's mono equivalent, 14/20.

### Font features
- Geist Mono in code: keep ligatures off (`font-variant-ligatures: none`) so `!=`, `=>`, `->`
  read as typed.
- Smoothing: `-webkit-font-smoothing: antialiased` (Geist is drawn for it).

## Shape and space

- `--radius: 14px` for surfaces (20px under `corner-shape: squircle`, since squircles read tighter;
  bump radii ~40% when squircles are on). Small inner items 10px; badges 5px (7px squircle).
- Controls are pills (`border-radius: 999px`) or 36px circles (`.icon-btn`).
- Button: `padding: 9px 14px 9px 16px`, `--fill` background, 16px text, 8px icon gap.
- Floating chrome (the portfolio's nav): translucent white `rgb(255 255 255 / 0.8)`,
  `backdrop-filter: saturate(1.6) blur(16px)`, ring `0 0 0 1px var(--line)` plus a soft drop
  `0 8px 24px -12px rgb(0 0 0 / 0.16)`.
- Elevated shadows are soft and low-contrast: `0 20px 32px rgb(0 0 0 / 0.1)`; on hover
  `drop-shadow(0 15px 17px rgb(0 0 0 / 0.16))`.
- Focus: `outline: 2px solid var(--ink); outline-offset: 3px`.

## Motion

Easing tokens (copy as is):

```css
--ease-out: cubic-bezier(0.23, 1, 0.32, 1);
--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
--spring-soft: linear(…);  /* calm, ~1% overshoot, 650ms: sheets, dialogs, panels */
--spring: linear(…);       /* buoyant, ~23% overshoot, 650ms: hover lift on media only */
```

(The full `linear()` stops are in the portfolio's `global.css`, lines 35 and 37.)

Rules:
- Colour and background changes: `200ms ease`.
- Press feedback: `transform: scale(0.97)` (buttons) / `scale(0.94)` (icon buttons), `160ms var(--ease-out)`.
- Arrow icons in buttons/links nudge `translate(2px, -2px)` on hover.
- Overlays (sheets, dialogs, lightbox) rise from below on `--spring-soft` 650ms; the backdrop is a
  separate plain fade, `500ms var(--ease-out)`, a white wash at ~0.9 opacity rather than a dark scrim.
- Entrances: `opacity 0 → 1`, `translateY(14px) → 0`, `700ms var(--ease-out)`, staggered 80ms.
- Images fade in once decoded (`600ms ease`), never pop.
- Prefer transitions over keyframes so interrupted motion reverses from where it is.
- Staggers on exit run in reverse order, tighter (22ms) than on entry (30ms).
- Hover effects only under `@media (hover: hover) and (pointer: fine)`.
- `prefers-reduced-motion: reduce`: drop transforms, keep short opacity fades (~200ms).
- A review tool is used for hours: no motion on keyboard-driven actions or high-frequency surfaces
  (diff scrolling, j/k navigation, hunk toggles).

## Applying it to mex

Map, don't copy: mex's existing token names (`--fg`, `--fg-muted`, `--border`, `--bg-subtle`, …) in
`src/ui/styles.css` should take these values, and the GitHub-blue `--accent` becomes ink for
interactive emphasis, with the orange reserved for rare highlights.
