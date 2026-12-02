// "Sentence hover": the sentence under the pointer is tinted and its actions come up by the line pointed at,
// without selecting anything (the popover itself is TextComments' selection popover).
//
// Kept cheap, as the pointer moves all the time: a block's sentences are split once and their line boxes measured
// once per layout; a move only stores where the pointer is, and at most once a frame the cached boxes of the block
// under it are hit-tested. The tint is a CSS custom highlight: no DOM changes.

import { splitSentences } from "./sentences.ts";

/** On one sentence for this long: it is lit. A pointer only crossing a sentence leaves it sooner. */
const SETTLE_MS = 90;
/** Stopped on the way to the actions: they go after all (or the sentence under the pointer takes over). */
const STALL_MS = 300;
/** This far back from the nearest it came to the actions, the pointer is no longer going to them (px). */
const TURN_BACK = 4;
/** Nothing is lit this soon after the page scrolled. */
const SCROLL_QUIET_MS = 150;

/** What holds sentences: the nearest of these around the pointer is split, without the blocks nested in it. */
const BLOCKS = "p, li, blockquote, td, th, dd, dt, h1, h2, h3, h4, h5, h6";
const HIGHLIGHT = "mex-sentence";

/** A box in the window's coordinates. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Sentence {
  block: HTMLElement;
  range: Range;
  /** Its text with white space collapsed, as a thread quotes it. */
  quote: string;
  /** One box per line of its text, relative to its block's box; measured once per layout. */
  lines: Box[];
  gen: number;
}

export interface SentenceHover {
  /** Forgets the lit sentence without calling `hide`: its actions were taken, or something else took the popover. */
  clear: () => void;
  dispose: () => void;
}

export function trackSentences(o: {
  root: () => HTMLElement | undefined;
  /** Whether sentences are lit at all right now. */
  enabled: () => boolean;
  /** Whether the text of `block` can be acted on. */
  accepts: (block: HTMLElement) => boolean;
  /** The actions' element while they are up: the pointer may travel to it over other sentences. */
  actions: () => HTMLElement | undefined;
  /** `s` is lit, pointed at on `line`, at `x` of the window. */
  show: (s: Sentence, line: Box, x: number) => void;
  hide: () => void;
}): SentenceHover {
  let cache = new WeakMap<HTMLElement, Sentence[]>();
  let layoutGen = 0; // goes up when the text may have moved: line boxes are measured again
  let lit: Sentence | null = null;
  let pending: Sentence | null = null;
  let settleTimer = 0, stallTimer = 0, frame = 0;
  let stalled = false, mouseIsDown = false;
  let px = -1, py = -1, lastScroll = 0;
  // Where the pointer last was on the lit sentence, and how far from the actions that is.
  let anchorX = 0, anchorY = 0, anchorGap = Infinity;
  // Since the pointer left the lit sentence: the nearest it has come to the actions, and whether it has been on them.
  let nearest = Infinity, fromActions = false;
  let target: Element | null = null;
  let watched: HTMLElement | undefined;

  // The text rendered again: its sentences are split anew. Changes in the margin's threads are not the text's.
  const mutations = new MutationObserver((records) => {
    if (records.every((r) => (r.target instanceof Element ? r.target : r.target.parentElement)?.closest(".margin, .thread"))) return;
    cache = new WeakMap();
    pending = null;
    if (lit && !lit.range.startContainer.isConnected) unlight();
  });
  // The text laid out again: the boxes are stale, and so is the place of the actions.
  const resizes = new ResizeObserver(() => {
    layoutGen++;
    if (lit) unlight();
  });
  const watch = (root: HTMLElement) => {
    if (root === watched) return;
    mutations.disconnect();
    resizes.disconnect();
    watched = root;
    mutations.observe(root, { childList: true, subtree: true, characterData: true });
    resizes.observe(root);
  };
  void document.fonts?.ready.then(() => layoutGen++);

  function sentencesOf(block: HTMLElement): Sentence[] {
    let sentences = cache.get(block);
    if (sentences) return sentences;
    sentences = [];
    cache.set(block, sentences);
    if (!o.accepts(block)) return sentences;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest(BLOCKS) === block ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const nodes: Array<{ node: Text; at: number }> = [];
    const code: boolean[] = []; // per character: inside `code`
    let text = "";
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const inCode = !!node.parentElement?.closest("code");
      nodes.push({ node, at: text.length });
      for (let i = 0; i < node.length; i++) code.push(inCode);
      text += node.data;
    }
    // Sentences come in order: the node an offset is in is looked for from the last one found.
    let n = 0;
    const nodeAt = (i: number, end: boolean) => {
      while (n + 1 < nodes.length && (end ? nodes[n + 1].at < i : nodes[n + 1].at <= i)) n++;
      return nodes[n];
    };
    for (const [from, to] of splitSentences(text, (i) => code[i])) {
      const range = document.createRange();
      const a = nodeAt(from, false);
      range.setStart(a.node, from - a.at);
      const b = nodeAt(to, true);
      range.setEnd(b.node, to - b.at);
      sentences.push({ block, range, quote: text.slice(from, to).replace(/\s+/g, " ").slice(0, 500), lines: [], gen: -1 });
    }
    return sentences;
  }

  function linesOf(s: Sentence, box: DOMRect): Box[] {
    if (s.gen === layoutGen) return s.lines;
    const lines: Box[] = [];
    for (const r of s.range.getClientRects()) {
      if (!r.width) continue;
      const top = r.top - box.top, bottom = r.bottom - box.top, left = r.left - box.left, right = r.right - box.left;
      const mid = (top + bottom) / 2;
      const line = lines.find((l) => mid > l.top && mid < l.bottom);
      if (line) {
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
        line.top = Math.min(line.top, top);
        line.bottom = Math.max(line.bottom, bottom);
      } else lines.push({ left, right, top, bottom });
    }
    s.lines = lines;
    s.gen = layoutGen;
    return lines;
  }

  /**
   * The sentence whose own text is at this point of the window (not the blank after a line's end), with the line.
   * Between two lines of text the nearer one counts.
   */
  function sentenceAt(el: Element | null, x: number, y: number): { s: Sentence; line: Box } | null {
    const root = o.root();
    if (!el || !root?.contains(el)) return null;
    watch(root);
    const block = el.closest<HTMLElement>(BLOCKS);
    if (!block || el.closest("pre")) return null;
    const sentences = sentencesOf(block);
    if (sentences.length === 0) return null;
    const box = block.getBoundingClientRect();
    const rx = x - box.left, ry = y - box.top;
    let best: { s: Sentence; line: Box } | null = null;
    let bestDy = 5;
    for (const s of sentences) {
      for (const line of linesOf(s, box)) {
        if (rx < line.left - 2 || rx > line.right + 2) continue;
        const dy = ry < line.top ? line.top - ry : ry > line.bottom ? ry - line.bottom : 0;
        if (dy < bestDy) {
          best = { s, line };
          bestDy = dy;
        }
      }
    }
    return best;
  }

  let highlight: any;
  function paint(range: Range | null) {
    const css = (globalThis as any).CSS;
    if (!css?.highlights) return;
    highlight ??= new (globalThis as any).Highlight(); // priority 0: under the quotes' own highlight, a commented passage keeps its colour
    highlight.clear();
    if (!range) return css.highlights.delete(HIGHLIGHT);
    highlight.add(range);
    css.highlights.set(HIGHLIGHT, highlight);
  }

  const stop = (...timers: Array<"settle" | "stall">) => {
    for (const t of timers) {
      if (t === "settle") (clearTimeout(settleTimer), (settleTimer = 0), (pending = null));
      if (t === "stall") (clearTimeout(stallTimer), (stallTimer = 0));
    }
  };
  function clear() {
    stop("settle", "stall");
    stalled = false;
    if (!lit) return;
    lit = null;
    paint(null);
  }
  function unlight() {
    const was = lit;
    clear();
    if (was) o.hide();
  }
  const selecting = () => mouseIsDown || !(window.getSelection()?.isCollapsed ?? true);

  function light(s: Sentence, line: Box, x: number, y: number) {
    if (selecting() || !o.enabled()) return;
    clear();
    lit = s;
    paint(s.range);
    const box = s.block.getBoundingClientRect();
    o.show(s, { left: line.left + box.left, right: line.right + box.left, top: line.top + box.top, bottom: line.bottom + box.top }, x);
    onSentence(x, y);
  }

  /** How far the point is from the actions; 0 on them. */
  function gapTo(r: DOMRect, x: number, y: number): number {
    return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  }
  /** The pointer is on the lit sentence, here. */
  function onSentence(x: number, y: number) {
    const r = o.actions()?.getBoundingClientRect();
    anchorX = x;
    anchorY = y;
    anchorGap = r ? gapTo(r, x, y) : Infinity;
    nearest = Infinity;
    fromActions = false;
    stalled = false;
    stop("stall");
  }

  /**
   * Whether the pointer, off the lit sentence, is going to its actions. It is when it is inside the triangle from
   * where it last was on the sentence to the near edge of the actions (a menu's "safe triangle") and is getting
   * nearer to them: nearer than it was on the sentence, and not turning back. Coming back from the actions, the
   * triangle alone counts. There the lit sentence stays, whatever else is crossed; anywhere else it goes at once.
   */
  function onTheWay(x: number, y: number): boolean {
    const r = o.actions()?.getBoundingClientRect();
    if (!r) return false;
    const above = r.bottom <= anchorY;
    const edge = above ? r.bottom : r.top;
    if (above ? y > anchorY + 6 || y < edge : y < anchorY - 6 || y > edge) return false;
    // The apex sits a little behind the pointer's last place on the sentence, so the first step sideways is still inside.
    const ax = anchorX, ay = anchorY + (above ? 10 : -10);
    const side = (x1: number, y1: number, x2: number, y2: number) => (x - x2) * (y1 - y2) - (x1 - x2) * (y - y2);
    const d1 = side(ax, ay, r.left - 12, edge), d2 = side(r.left - 12, edge, r.right + 12, edge), d3 = side(r.right + 12, edge, ax, ay);
    if ((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)) return false;
    if (fromActions) return true;
    const gap = gapTo(r, x, y);
    if (gap > anchorGap - 0.5 || gap > nearest + TURN_BACK) return false;
    nearest = Math.min(nearest, gap);
    return true;
  }

  /** The hover work: at most once per animation frame, however many moves came in. */
  function step() {
    frame = 0;
    if (!o.enabled()) return unlight();
    if (selecting() || performance.now() - lastScroll < SCROLL_QUIET_MS) return;
    if (target && o.actions()?.contains(target)) {
      fromActions = true;
      return stop("settle", "stall");
    }
    const hit = sentenceAt(target, px, py);
    if (!lit) {
      // Nothing lit: the sentence the pointer stays on for SETTLE_MS is.
      if (!hit) stop("settle");
      else if (pending !== hit.s) {
        stop("settle");
        pending = hit.s;
        settleTimer = window.setTimeout(() => {
          settleTimer = 0;
          pending = null;
          if (performance.now() - lastScroll < SCROLL_QUIET_MS) return;
          const still = sentenceAt(target, px, py);
          if (still) light(still.s, still.line, px, py);
        }, SETTLE_MS);
      }
    } else if (hit?.s === lit) {
      onSentence(px, py);
    } else if (!stalled && onTheWay(px, py)) {
      // Heading for the actions: the lit sentence stays, unless the pointer stops here.
      stop("stall");
      stallTimer = window.setTimeout(() => {
        stallTimer = 0;
        stalled = true;
        frame ||= requestAnimationFrame(step);
      }, STALL_MS);
    } else if (hit) {
      light(hit.s, hit.line, px, py); // from one sentence to the next: at once
    } else {
      unlight(); // off its text and not going to its actions: it goes at once
    }
  }

  // Per move: a few assignments; the rest waits for the frame.
  const onMove = (e: PointerEvent) => {
    if (mouseIsDown || e.pointerType === "touch") return;
    // The browser sends a move with the same coordinates when the page scrolls under a still pointer: not the hand's.
    if (e.clientX === px && e.clientY === py) return;
    px = e.clientX;
    py = e.clientY;
    target = e.target instanceof Element ? e.target : null;
    frame ||= requestAnimationFrame(step);
  };
  const onLeave = () => {
    target = null;
    unlight();
  };
  // A press starts an ordinary selection (or is a plain click): the sentence's actions get out of the way.
  const onDown = (e: MouseEvent) => {
    if (e.target instanceof Node && o.actions()?.contains(e.target)) return;
    mouseIsDown = true;
    unlight();
  };
  const onUp = () => (mouseIsDown = false);
  // Scrolling (and its momentum) moves the text under a still pointer: what was lit goes, and nothing new is lit
  // until the hand moves the pointer again.
  const onScroll = () => {
    lastScroll = performance.now();
    unlight();
  };

  document.addEventListener("pointermove", onMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("mouseup", onUp, true);
  window.addEventListener("blur", onUp);
  window.addEventListener("scroll", onScroll, { passive: true, capture: true });

  return {
    clear,
    dispose: () => {
      document.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("mouseup", onUp, true);
      window.removeEventListener("blur", onUp);
      window.removeEventListener("scroll", onScroll, true);
      mutations.disconnect();
      resizes.disconnect();
      cancelAnimationFrame(frame);
      clear();
    },
  };
}
