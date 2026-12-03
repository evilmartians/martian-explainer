// Diagrams in explanations: a ```mermaid block arrives as `.diagram` with its source in a <pre>
// (see `media` in core/aspect.ts) and is drawn here in the page's colours. Mermaid is large, so it
// is loaded only when a page has a diagram. A source Mermaid cannot read stays as the code it is.

type Mermaid = (typeof import("mermaid"))["default"];

let mermaid: Promise<Mermaid> | undefined;
let count = 0;
/** Drawn diagrams by theme and source: the lists re-create their elements whenever the review is loaded again. */
const drawn = new Map<string, string>();

const isDark = () => document.documentElement.classList.contains("dark");

/** A CSS colour as `#rrggbb`: Mermaid derives its shades from the colours it is given and does not read `oklch()`. */
function hex(color: string): string {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** The near-monochrome look of the page (DESIGN.md): ink lines and text, subtle fills, grey borders. */
function configure(m: Mermaid) {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => hex(css.getPropertyValue(name).trim());
  const [bg, subtle, fg, muted, border] = [v("--bg"), v("--bg-subtle"), v("--fg"), v("--fg-muted"), v("--border-strong")];
  m.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    look: "classic",
    fontFamily: css.getPropertyValue("--sans").trim(),
    themeVariables: {
      darkMode: isDark(),
      fontSize: "14px",
      background: bg,
      primaryColor: subtle,
      primaryTextColor: fg,
      primaryBorderColor: border,
      secondaryColor: subtle,
      secondaryTextColor: fg,
      secondaryBorderColor: border,
      tertiaryColor: bg,
      tertiaryTextColor: fg,
      tertiaryBorderColor: border,
      lineColor: muted,
      textColor: fg,
      mainBkg: subtle,
      nodeBorder: border,
      clusterBkg: bg,
      clusterBorder: border,
      edgeLabelBackground: bg,
      noteBkgColor: subtle,
      noteTextColor: fg,
      noteBorderColor: border,
      actorBkg: subtle,
      actorBorder: border,
      actorTextColor: fg,
      actorLineColor: border,
      signalColor: muted,
      signalTextColor: fg,
      labelBoxBkgColor: subtle,
      labelBoxBorderColor: border,
      labelTextColor: fg,
      loopTextColor: fg,
      activationBkgColor: subtle,
      activationBorderColor: border,
    },
  });
}

async function draw(el: HTMLElement) {
  const source = el.dataset.source ?? el.textContent ?? "";
  el.dataset.source = source;
  const theme = isDark() ? "dark" : "light";
  if (el.dataset.drawn === theme) return;
  el.dataset.drawn = theme;
  const key = theme + "\n" + source;
  let svg = drawn.get(key);
  if (svg === undefined) {
    try {
      const m = await (mermaid ??= import("mermaid").then((x) => x.default));
      configure(m);
      svg = (await m.render(`diagram-${++count}`, source)).svg;
    } catch {
      // Mermaid leaves its working element, `d` + the id, in the body when it fails.
      document.getElementById(`ddiagram-${count}`)?.remove();
      svg = "";
    }
    drawn.set(key, svg);
  }
  // Drawn for another theme meanwhile, or gone from the page.
  if (el.dataset.drawn !== theme || !el.isConnected) return;
  if (svg) el.innerHTML = svg;
  else el.classList.add("diagram-failed");
}

const drawAll = () => {
  const theme = isDark() ? "dark" : "light";
  for (const el of document.querySelectorAll<HTMLElement>(".diagram")) {
    if (el.dataset.drawn !== theme) void draw(el);
  }
};

/** Draws every diagram on the page, as they appear and again when the theme changes. */
export function watchDiagrams() {
  new MutationObserver(() => drawAll()).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(() => drawAll()).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => requestAnimationFrame(drawAll));
  drawAll();
}
