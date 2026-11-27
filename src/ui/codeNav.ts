// Keyboard navigation on the Code page works on the rendered DOM: targets
// (runs of changed rows, files, comment threads) are found by their classes
// under the page's root, in document order, which is also top-to-bottom.
//
// A step goes through an ordered list of stops, and one function, `locate`,
// says where the reader is in it: how many stops are behind them. The next
// stop, the previous one and the toolbar's "change N of M" all come from that
// number, so they cannot disagree.
//
// A collapsed file renders no rows, so among changes or threads it is a stop
// that stands for what it holds, and stepping onto it opens it: the changes
// and threads are those of the diff, not of the files that happen to be open.
//
// Where the reader is: at the place the last move took them to, while the
// page has not been scrolled since; otherwise wherever the page is, measured
// against a "reading line" just below the sticky headers.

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

/**
 * What a step among changes or threads needs to know about the files: how
 * many of them a file has to show (a collapsed file with none is not a stop),
 * and how to open a collapsed one. `open` has to render the file at once;
 * lines it loads later are waited for (see `Place.seek`).
 */
export type Holders = { count: (path: string) => number; open: (path: string) => void };

/**
 * The place a move took the reader to. `at` is where on the screen the
 * element ended up (the aim, unless the page could not scroll that far),
 * `height` how high the page was then.
 * `after`: the element is a file the reader has just closed, so what it holds
 * is behind them. `seek`: the target the move was for is not rendered yet
 * (the file is loading); it is moved to when it shows up.
 */
type Place = { el: HTMLElement; scrollY: number; at: number; height: number; after: boolean; seek?: () => HTMLElement | undefined };

/** `behind` stops are behind the reader; `current`: they are at the last of those, so the previous stop is the one before it. */
type Cursor = { behind: number; current: boolean };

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

  let last: Place | null = null;
  /** Nothing visited yet at the top of the page: everything is ahead of the reader, and they are in no file. */
  const fresh = () => !last && window.scrollY === 0;
  /** The place the reader is at, while the page has not been scrolled since they got there. */
  const here = () => (last?.el.isConnected && last.scrollY === window.scrollY ? last : null);

  const height = () => root()?.offsetHeight ?? 0;

  /** Scrolls so that the place's element is at the line `aim` gives, as far as the page allows. */
  const put = (place: Place, aim: () => number) => {
    window.scrollBy({ top: place.el.getBoundingClientRect().top - aim() });
    place.scrollY = window.scrollY;
    place.at = place.el.getBoundingClientRect().top;
    place.height = height();
  };

  // A place is held: when the page grows or shrinks around it (a file opened
  // by a step loads its lines, another one is collapsed), its element is put
  // back where the move left it. The reader scrolling lets go of it.
  let holding = false;
  let observer: ResizeObserver | undefined;
  const resized = () => {
    if (!holding || !last) return;
    const found = last.seek?.();
    if (found) {
      last = { ...last, el: found, seek: undefined };
      put(last, line);
    } else if (last.el.isConnected) {
      const at = last.at;
      put(last, () => at);
    }
  };
  const letGo = (e: Event) => {
    // A modifier pressed alone moves nothing.
    if (e instanceof KeyboardEvent && ["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    holding = false;
  };
  const INTENT = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
  for (const e of INTENT) window.addEventListener(e, letGo, { capture: true, passive: true });
  // Not every scroll of the reader comes with one of those (a scrollbar dragged,
  // a jump to an anchor). The page scrolled while it stayed as high as it was:
  // that was not the page changing around the place, which `resized` sees first.
  const scrolled = () => {
    if (holding && last && window.scrollY !== last.scrollY && height() === last.height) holding = false;
  };
  window.addEventListener("scroll", scrolled, { passive: true });

  /** A move of the reader: `el` goes to the line `aim` gives and is the place they are at. */
  const moveTo = (el: HTMLElement, aim: () => number, more: Pick<Place, "seek"> & { after?: boolean } = {}) => {
    last = { el, scrollY: 0, at: 0, height: 0, after: !!more.after, seek: more.seek };
    put(last, aim);
    holding = true;
    const page = root();
    if (!observer && page) (observer = new ResizeObserver(resized)).observe(page);
  };

  /** `b` comes after `a` in the document (also when it is inside `a`). */
  const follows = (b: HTMLElement, a: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  /**
   * Where the reader is among `stops`. `y` is the line targets are measured
   * against. `holders`: files among the stops are collapsed ones standing for
   * what they hold (see `stopsOf`), not targets themselves; such a file is
   * ahead of the reader while its header is in sight and no target below it
   * is behind them, and behind them once they have closed it.
   */
  const locate = (stops: HTMLElement[], y: number, holders: boolean): Cursor => {
    const holder = (el: HTMLElement) => holders && el.matches(FILE);
    const place = here();
    if (place) {
      const at = stops.indexOf(place.el);
      if (at >= 0) return holder(place.el) ? { behind: at + (place.after ? 1 : 0), current: false } : { behind: at + 1, current: true };
      // At something that is not a stop (a file moved to, a target of another kind): by the order in the document.
      const next = stops.findIndex((el) => follows(el, place.el));
      return { behind: next < 0 ? stops.length : next, current: false };
    }
    if (fresh()) return { behind: 0, current: false };
    let behind = countAbove(stops, y + 2);
    // Collapsed files between the top and the line, with nothing behind the reader below them.
    const fileY = top() - 2;
    while (behind > 0 && holder(stops[behind - 1]) && stops[behind - 1].getBoundingClientRect().top >= fileY) behind--;
    // The target at the line itself is the current one.
    const prev = stops[behind - 1];
    return { behind, current: !!prev && !holder(prev) && prev.getBoundingClientRect().top > y - 2 };
  };

  const step = (stops: HTMLElement[], cursor: Cursor, dir: 1 | -1) =>
    stops[dir === 1 ? cursor.behind : cursor.behind - (cursor.current ? 2 : 1)] ?? null;

  /** The `selector` targets on the page and the collapsed files that hold more of them, in document order. */
  const stopsOf = (selector: string, files: Holders) =>
    all(`${selector}, ${COLLAPSED}`).filter((el) => !el.matches(FILE) || files.count(el.dataset.path!) > 0);

  /**
   * Moves a step among the `selector` targets and returns what was moved to,
   * or null at the end. A collapsed file on the way is opened, and its first
   * target (the last one, going up) is moved to; while the file has not
   * rendered it yet, the reader waits at the file's top.
   */
  const move = (selector: string, dir: 1 | -1, files: Holders) => {
    const stops = stopsOf(selector, files);
    const stop = step(stops, locate(stops, line(), true), dir);
    if (!stop?.matches(FILE)) {
      if (stop) moveTo(stop, line);
      return stop;
    }
    files.open(stop.dataset.path!);
    const find = () => [...stop.querySelectorAll<HTMLElement>(selector)].at(dir === 1 ? 0 : -1);
    const target = find();
    if (target) moveTo(target, line);
    else moveTo(stop, top, { seek: find });
    return target ?? stop;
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

  const fileOf = (path: string) => all(FILE).find((f) => f.dataset.path === path);

  return {
    /**
     * Moves to the next/previous change of the diff; returns false when there
     * is none. `files.count` is the number of changes of a file.
     */
    change(dir: 1 | -1, files: Holders): boolean {
      const target = move(CHANGE, dir, files);
      if (!target) return false;
      focusChange(target.matches(CHANGE) ? target : null);
      return true;
    },
    file(dir: 1 | -1): boolean {
      const stops = all(FILE);
      const target = step(stops, locate(stops, top(), false), dir);
      if (!target) return false;
      moveTo(target, top);
      focusChange(null);
      return true;
    },
    /**
     * Moves to the next/previous comment thread of the diff. `files.count` is
     * the number of threads a file shows when open. The change gone from is no
     * longer the current one.
     */
    thread(dir: 1 | -1, files: Holders): boolean {
      if (!move(THREAD, dir, files)) return false;
      focusChange(null);
      return true;
    },
    /**
     * Scrolls a file's header to the top, or keeps it there (after collapsing
     * a file scrolled past). `closed`: the reader has just closed this file,
     * so what it holds is behind them: the next change is below it, the
     * previous one inside it.
     */
    showFile(path: string, closed = false) {
      const el = fileOf(path);
      if (el) moveTo(el, top, { after: closed });
    },
    /** The reader has closed the file they were in without being moved (a click on its header): they are at its end. */
    closedFile(path: string) {
      const el = fileOf(path);
      if (!el) return;
      last = { el, scrollY: window.scrollY, at: el.getBoundingClientRect().top, height: height(), after: true };
      holding = false;
    },
    /**
     * The file just moved to, while the page has not scrolled since; otherwise
     * the one under the reading line. Collapsing files makes the page short,
     * so the reading line alone may point at an earlier file.
     */
    currentFile(): string | undefined {
      const place = here();
      if (place) return place.el.closest<HTMLElement>(FILE)?.dataset.path;
      const files = all(FILE);
      return files[Math.max(0, countAbove(files, line()) - 1)]?.dataset.path;
    },
    /** The reader is in this file. At the top of a page where nothing was visited they are not in any yet. */
    inFile(path: string): boolean {
      return !fresh() && this.currentFile() === path;
    },
    /** The current change: the focused one, or the last one above the reading line. */
    currentChange(): HTMLElement | undefined {
      if (focused[0]?.isConnected) return focused[0];
      const starts = all(CHANGE);
      return starts[countAbove(starts, line() + 2) - 1];
    },
    /** Rows of the current change; the last one is where a comment on it goes. */
    focusedRows: () => focused.filter((r) => r.isConnected),
    /**
     * `index` (1-based; 0 before the first) and `total` of the changes, for
     * the toolbar: the changes behind the reader, as the next step sees them.
     * A collapsed file counts for all the changes it holds.
     */
    position(files: Holders): { index: number; total: number } {
      const stops = stopsOf(CHANGE, files);
      const { behind } = locate(stops, line(), true);
      let index = 0;
      let total = 0;
      stops.forEach((el, i) => {
        const changes = el.matches(FILE) ? files.count(el.dataset.path!) : 1;
        total += changes;
        if (i < behind) index += changes;
      });
      return { index, total };
    },
    clearFocus: () => focusChange(null),
    focusChange,
    /** Releases what the navigation listens to; call it when the page goes away. */
    dispose() {
      observer?.disconnect();
      for (const e of INTENT) window.removeEventListener(e, letGo, true);
      window.removeEventListener("scroll", scrolled);
    },
  };
}

export type CodeNav = ReturnType<typeof createCodeNav>;

/** The row after `row`, going on into the next chunk's table (see Chunks in Diff.tsx). */
function nextRow(row: Element): Element | null {
  return row.nextElementSibling ?? row.closest(".diff-chunk")?.nextElementSibling?.querySelector("tr") ?? null;
}
