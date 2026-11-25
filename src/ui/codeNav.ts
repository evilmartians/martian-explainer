// Keyboard navigation on the Code page works on the rendered DOM: targets
// (runs of changed rows, files, comment threads) are found by their classes
// under the page's root, in document order, which is also top-to-bottom.
// A collapsed file renders no rows, so going through the changes stops at the
// file itself and opens it: the changes are those of the diff, not of the
// files that happen to be open.
// Positions are measured against a "reading line" just below the sticky
// headers, so "next" means the first target below where the eye is.

const CHANGE = "tr.chg-start";
const FILE = "section.diff";
const COLLAPSED = `${FILE}.collapsed`;
const THREAD = "tr.comment-row, .file-threads";

/** Gap between the sticky headers and a target scrolled to. */
const MARGIN = 64;

/**
 * Where file headers stick, below the bars that are sticky at this window width: files are scrolled
 * to start here. `root` holds the page. Taken from the stylesheet (the `top` of a file header), not
 * measured on screen: a bar that is not sticky, or not yet stuck, is somewhere else until the page scrolls.
 */
export function filesTop(root: ParentNode | undefined): number {
  const header = root?.querySelector(".diff-header");
  return (header && parseFloat(getComputedStyle(header).top)) || 0;
}

/** Where a change or thread is scrolled to on the Code page: below the toolbar and a file header. */
export function readingLine(root: ParentNode | undefined): number {
  return filesTop(root) + (root?.querySelector(".diff-header")?.getBoundingClientRect().height ?? 0) + MARGIN;
}

export function createCodeNav(root: () => HTMLElement | undefined) {
  const top = () => filesTop(root());
  const line = () => readingLine(root());
  const all = (selector: string) => [...(root()?.querySelectorAll<HTMLElement>(selector) ?? [])];

  /** Number of `els` whose top is at or above `y` (binary search: they are in vertical order). */
  const countAbove = (els: HTMLElement[], y: number) => {
    let lo = 0;
    let hi = els.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (els[mid].getBoundingClientRect().top <= y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const scrollTo = (el: HTMLElement, y: number) => {
    window.scrollBy({ top: el.getBoundingClientRect().top - y });
    last = { el, scrollY: window.scrollY };
  };

  // The target moved to last and the scroll position it left. While the page
  // stays there, the next step goes from that target: near the end of the
  // page targets cannot reach the reading line, so position alone would stall.
  let last: { el: HTMLElement; scrollY: number } | null = null;

  /** The next (`dir` 1) or previous (-1) element after the line `y`, or null at the end. */
  const step = (els: HTMLElement[], y: number, dir: 1 | -1) => {
    const from = last && last.scrollY === window.scrollY ? els.indexOf(last.el) : -1;
    if (from >= 0) return els[from + dir] ?? null;
    // Nothing visited yet at the top of the page: start from the first one.
    if (!last && window.scrollY === 0 && dir === 1) return els[0] ?? null;
    const above = countAbove(els, y + 2);
    if (dir === 1) return els[above] ?? null;
    // The one at the line itself counts as current, not previous.
    const atLine = above > 0 && els[above - 1].getBoundingClientRect().top > y - 2;
    return els[above - (atLine ? 2 : 1)] ?? null;
  };

  let focused: HTMLElement[] = [];
  /** Marks the rows of the change starting at `start` as the current one. */
  const focusChange = (start: HTMLElement | null) => {
    for (const row of focused) row.classList.remove("chg-focus");
    focused = [];
    for (let row: Element | null = start; row; row = nextRow(row)) {
      if (row.matches("tr.comment-row")) continue;
      if (row !== start && !row.matches("tr.chg")) break;
      focused.push(row as HTMLElement);
    }
    for (const row of focused) row.classList.add("chg-focus");
  };

  return {
    /**
     * Moves to the next/previous change; returns false when there is none.
     * A collapsed file on the way is a stop of its own: `open` has to render
     * it (synchronously), and its first change (the last one, going up) is
     * the one moved to. A file that shows no changes then, a binary one or
     * one still loading, is moved to as a file.
     */
    change(dir: 1 | -1, open: (path: string) => void): boolean {
      let target = step(all(`${CHANGE}, ${COLLAPSED}`), line(), dir);
      if (!target) return false;
      if (target.matches(FILE)) {
        const file = target;
        open(file.dataset.path!);
        const changes = [...file.querySelectorAll<HTMLElement>(CHANGE)];
        const change = changes.at(dir === 1 ? 0 : -1);
        if (!change) {
          scrollTo(file, top());
          focusChange(null);
          return true;
        }
        target = change;
      }
      scrollTo(target, line());
      focusChange(target);
      return true;
    },
    file(dir: 1 | -1): boolean {
      const target = step(all(FILE), top(), dir);
      if (!target) return false;
      scrollTo(target, top());
      focusChange(null);
      return true;
    },
    thread(dir: 1 | -1): boolean {
      const target = step(all(THREAD), line(), dir);
      if (!target) return false;
      scrollTo(target, line());
      return true;
    },
    /** Scrolls a file's header to the top, or keeps it there (after collapsing a file scrolled past). */
    showFile(path: string) {
      const el = all(FILE).find((f) => f.dataset.path === path);
      if (el) scrollTo(el, top());
    },
    /**
     * The file just moved to, while the page has not scrolled since; otherwise
     * the one under the reading line. Collapsing files makes the page short,
     * so the reading line alone may point at an earlier file.
     */
    currentFile(): string | undefined {
      if (last?.el.isConnected && last.scrollY === window.scrollY) return last.el.closest<HTMLElement>(FILE)?.dataset.path;
      const files = all(FILE);
      return files[Math.max(0, countAbove(files, line()) - 1)]?.dataset.path;
    },
    /** The current change: the focused one, or the last one above the reading line. */
    currentChange(): HTMLElement | undefined {
      if (focused[0]?.isConnected) return focused[0];
      const starts = all(CHANGE);
      return starts[countAbove(starts, line() + 2) - 1];
    },
    /** Rows of the current change; the last one is where a comment on it goes. */
    focusedRows: () => focused.filter((r) => r.isConnected),
    /** `index` (1-based; 0 above the first) and `total` of the changes, for the toolbar. */
    position(): { index: number; total: number } {
      const starts = all(CHANGE);
      return { index: countAbove(starts, line() + 2), total: starts.length };
    },
    clearFocus: () => focusChange(null),
    focusChange,
  };
}

export type CodeNav = ReturnType<typeof createCodeNav>;

/** The row after `row`, going on into the next chunk's table (see Chunks in Diff.tsx). */
function nextRow(row: Element): Element | null {
  return row.nextElementSibling ?? row.closest(".diff-chunk")?.nextElementSibling?.querySelector("tr") ?? null;
}
