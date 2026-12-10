// Comments on aspect text: select a passage -> "Comment", "Explain" or "Rephrase" popover
// -> a thread anchored by {aspect, quote}. Used by the main page (summaries)
// and the aspect page (summary + details); a thread shows wherever its quote
// appears, in a margin column beside the text at the height of its quote.
// The main page leaves out threads on an aspect's details.
// Selecting text inside a thread quotes it in a reply to that thread instead.
// On aspect text the sentence under the pointer gets the same popover without selecting (sentenceHover.ts).
//
// The Decisions page uses the same for the text of a logged decision; there a
// thread may also be on a decision as a whole, with no quote, and sits at the
// top of it.

import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { Portal } from "solid-js/web";
import type { DecisionAnchor, TextAnchor, Thread } from "../../core/types.ts";
import { useComments, type Conversation } from "../comments.tsx";
import { CommentThread, quoteInReply } from "./CommentThread.tsx";
import { ChevronDownIcon } from "../icons.tsx";
import { createSlide } from "../slide.ts";
import { trackSentences } from "../sentenceHover.ts";

/** What a margin thread is on: a passage of an aspect or of a decision, or a decision as a whole. */
export type Quoting = TextAnchor | DecisionAnchor;

/** What the selected text belongs to: `Quoting` without the quote. */
type Subject = Omit<TextAnchor, "quote"> | Omit<DecisionAnchor, "quote">;

/** What a selection is about: a new thread on the text of an aspect or a decision, or a reply in an open thread. */
type Target = { kind: "new"; subject: Subject } | { kind: "reply"; threadId: number };

const EXPLAIN = "Explain this, or tell me more about it.";
const REPHRASE = "Say this again in different words: it is not clear what it means.";

/**
 * Watches text selection inside `root`. Elements carrying `data-aspect` tell
 * which aspect a selection belongs to, ones carrying `data-decision` (the id,
 * with the question in `data-question`) which decision; `.thread[data-thread]`
 * marks a thread a selection can be quoted into. Returns the popover element to render and
 * the passage the user chose to comment on.
 *
 * Listens for mouseup on the whole document, not just `root`: a drag that
 * selects text in `root` can end anywhere, e.g. left of the column or on the
 * heading above it when selecting from the end back to the start.
 *
 * With `sentences`, the sentence of aspect text under the pointer is tinted and the popover comes up by the line
 * pointed at, without a selection; a selection takes over from it. The keys C, E and R then act on what the popover
 * is on, the lit sentence or the selection.
 */
export function useSelectionPopover(root: () => HTMLElement | undefined, options: { sentences?: boolean } = {}) {
  const comments = useComments();
  const [popover, setPopover] = createSignal<{
    target: Target;
    quote: string;
    x: number;
    y: number;
    /** On a lit sentence, not a selection. */
    sentence?: boolean;
    /** Under the line it is at, not above it. */
    below?: boolean;
  } | null>(null);
  const [quoting, setQuoting] = createSignal<Quoting | null>(null);
  let popoverEl: HTMLDivElement | undefined;

  // The popover's size is the same every time it comes up on a page: measured when it first does (it is placed before it is rendered).
  let size = { width: options.sentences ? 305 : 236, height: 34, measured: false };
  /**
   * Puts the popover over the line from `line.top` to `line.bottom`, centred on `x` (all of the window), and kept
   * clear of the window's edges and of `within`'s: near an edge it moves to the free side. Above the line, so what
   * is still to be read stays clear; only where it would go under the top bar it goes below the line instead.
   */
  const put = (on: { target: Target; quote: string; sentence?: boolean }, x: number, line: { top: number; bottom: number }, within?: DOMRect) => {
    const place = () => {
      const half = size.width / 2, height = size.height + 8;
      const bar = document.querySelector(".masthead")?.getBoundingClientRect().bottom ?? 0;
      const below = line.top - height < bar && line.bottom + height <= window.innerHeight;
      const page = document.documentElement.clientWidth;
      const min = Math.max((within?.left ?? 0) + 1, EDGE) + half, max = Math.min((within?.right ?? page) - 1, page - EDGE) - half;
      const left = min > max ? page / 2 : Math.max(min, Math.min(max, x));
      setPopover({ ...on, below, x: left + window.scrollX, y: (below ? line.bottom : line.top) + window.scrollY });
    };
    place();
    if (popoverEl && !size.measured) {
      size = { width: Math.ceil(popoverEl.getBoundingClientRect().width), height: popoverEl.offsetHeight, measured: true };
      place();
    }
  };

  const hover = options.sentences
    ? trackSentences({
        root,
        enabled: () => !comments.readOnly(),
        accepts: (block) => !!closest(block, ".prose") && sentenceTarget(block) !== null,
        actions: () => (popover()?.sentence ? popoverEl : undefined),
        // By the line pointed at, at the pointer, inside the aspect.
        show: (s, line, x) => {
          const target = sentenceTarget(s.block);
          const holder = closest(s.block, "[data-aspect]")?.getBoundingClientRect();
          if (target && holder) put({ target, quote: s.quote, sentence: true }, x, line, holder);
        },
        hide: () => popover()?.sentence && setPopover(null),
      })
    : undefined;
  onCleanup(() => hover?.dispose());

  const onMouseUp = () => {
    setTimeout(() => {
      // No selection: its popover goes. A lit sentence's stays (a press outside it has put it away already).
      const none = () => {
        if (!popover()?.sentence) setPopover(null);
      };
      const el = root();
      const sel = window.getSelection();
      if (!el || !sel || sel.isCollapsed || sel.rangeCount === 0) return none();
      hover?.clear();
      const range = clipTo(sel.getRangeAt(0), el);
      const text = range && quotedText(range).replace(/\s+/g, " ").trim();
      if (!range || !text) return setPopover(null);
      const ends = selectedTextEnds(range);
      if (!ends) return setPopover(null);
      const target = selectionTarget(...ends);
      if (!target || comments.readOnly()) return setPopover(null);
      const rect = range.getBoundingClientRect();
      put({ target, quote: text.slice(0, 500) }, rect.left + rect.width / 2, rect);
    });
  };
  document.addEventListener("mouseup", onMouseUp);
  onCleanup(() => document.removeEventListener("mouseup", onMouseUp));
  const close = () => {
    hover?.clear();
    setPopover(null);
    window.getSelection()?.removeAllRanges();
  };
  const comment = () => {
    const { target, quote } = popover()!;
    if (target.kind === "new") setQuoting({ ...target.subject, quote });
    else quoteInReply(target.threadId, quote);
    close();
  };
  const ask = (request: string) => {
    const { target, quote } = popover()!;
    close();
    if (target.kind === "new") void comments.start({ ...target.subject, quote }, request);
    else void comments.reply(target.threadId, `> ${quote}\n\n${request}`);
  };


  // C, E and R are the popover's three buttons. By the key's place, not its letter: they work in any keyboard layout.
  const actions: Record<string, () => void> = { KeyC: comment, KeyE: () => ask(EXPLAIN), KeyR: () => ask(REPHRASE) };
  if (options.sentences) {
    const onKey = (e: KeyboardEvent) => {
      if (!popover() || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "Escape" && popover()!.sentence) return close();
      const action = actions[e.code];
      if (!action) return;
      e.preventDefault();
      action();
    };
    document.addEventListener("keydown", onKey);
    onCleanup(() => document.removeEventListener("keydown", onKey));
  }
  const Key = (props: { children: string }) => (
    <Show when={options.sentences}>
      <kbd>{props.children}</kbd>
    </Show>
  );

  const Popover = () => (
    <Show when={popover()}>
      {(p) => (
        <Portal>
          <div
            class="selection-popover"
            classList={{ below: p().below }}
            ref={popoverEl}
            style={{ left: `${p().x}px`, top: `${p().y}px` }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button onClick={comment}>
              Comment
              <Key>C</Key>
            </button>
            <button onClick={() => ask(EXPLAIN)} title="Ask the agent to explain the selected passage">
              Explain
              <Key>E</Key>
            </button>
            <button onClick={() => ask(REPHRASE)} title="Ask the agent to say the selected passage in different words">
              Rephrase
              <Key>R</Key>
            </button>
          </div>
        </Portal>
      )}
    </Show>
  );

  return { Popover, quoting, setQuoting };
}

/**
 * The part of `range` inside `el`, or null if they do not overlap. Dragging
 * past the text can carry a selection out of `el`, e.g. onto the page heading
 * when selecting from the end of a paragraph back to its start.
 */
function clipTo(range: Range, el: HTMLElement): Range | null {
  const clipped = document.createRange();
  clipped.selectNodeContents(el);
  const start = clipped.comparePoint(range.startContainer, range.startOffset);
  const end = clipped.comparePoint(range.endContainer, range.endOffset);
  if (start > 0 || end < 0) return null;
  if (start === 0) clipped.setStart(range.startContainer, range.startOffset);
  if (end === 0) clipped.setEnd(range.endContainer, range.endOffset);
  return clipped.collapsed ? null : clipped;
}

/**
 * The first and last text nodes with selected characters in them. The range's
 * own boundaries can sit outside the text: dragging past the start of a line
 * puts one on a container element, or on the previous block at offset 0.
 */
function selectedTextEnds(range: Range): [Text, Text] | null {
  const root = range.commonAncestorContainer;
  if (root instanceof Text) return [root, root];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let first: Text | null = null;
  let last: Text | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (!node.data.slice(from, to).trim()) continue;
    first ??= node;
    last = node;
  }
  return first && last ? [first, last] : null;
}

/** Parts of the text that are never quoted (a decision's badge and its button, a diagram): labels and drawings, not what was written. */
const UNQUOTED = "[data-unquoted]";

/** The text of `range` as `findRange` will look for it: without the `UNQUOTED` parts, which `Range.toString()` includes. */
function quotedText(range: Range): string {
  const root = range.commonAncestorContainer;
  if (root instanceof Text) return range.toString();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!range.intersectsNode(node) || closest(node, UNQUOTED)) continue;
    text += node.data.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : node.length);
  }
  return text;
}

function selectionTarget(anchor: Node | null, focus: Node | null): Target | null {
  const thread = closest(anchor, ".thread[data-thread]");
  if (thread) return thread === closest(focus, ".thread[data-thread]") ? { kind: "reply", threadId: Number(thread.getAttribute("data-thread")) } : null;
  if (closest(anchor, ".diff") || closest(anchor, ".thread") || closest(anchor, ".margin")) return null;
  const holder = closest(anchor, "[data-aspect], [data-decision]");
  // A selection running into another aspect or decision is of neither: its quote would not be found in one.
  if (!(holder instanceof HTMLElement) || holder !== closest(focus, "[data-aspect], [data-decision]")) return null;
  const { aspect, decision, question } = holder.dataset;
  if (decision) return question ? { kind: "new", subject: { kind: "decision", decision, question } } : null;
  return aspect ? { kind: "new", subject: { kind: "text", aspect } } : null;
}

/** What a sentence of aspect text in `block` is about; null for other text (a decision's, a thread's, a diff's). */
function sentenceTarget(block: Element): Target | null {
  const target = selectionTarget(block, block);
  return target?.kind === "new" && target.subject.kind === "text" ? target : null;
}

/** The least room between the popover and an edge of the window. */
const EDGE = 8;

/** The element holding the text a thread is on. */
const holderSelector = (a: Quoting) => (a.kind === "text" ? `[data-aspect="${CSS.escape(a.aspect)}"]` : `[data-decision="${CSS.escape(a.decision)}"]`);

/** The head of a margin card: the quoted passage, or the question of a decision discussed as a whole. */
const cardLabel = (a: Quoting) => (a.kind === "decision" ? (a.quote ?? a.question) : a.quote);

// Collapsed threads, by id; kept across pages so the main page and an aspect page agree.
const [collapsed, setCollapsed] = createSignal<ReadonlySet<number>>(new Set());
const toggleCollapsed = (id: number) =>
  setCollapsed((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

/** Opens the margin card of thread `id`, so the thread in it is rendered (see threadFocus.ts). */
export function expandThread(id: number) {
  if (collapsed().has(id)) toggleCollapsed(id);
}

/** Whether the card of thread `id` (in the margin or in a diff) is folded to its head. */
export const isThreadCollapsed = (id: number) => collapsed().has(id);
export { toggleCollapsed as toggleThreadCollapsed };

const GAP = 8;

/**
 * The margin column beside `text`: the threads of `aspects` and `decisions`
 * plus the composer for a pending quote, each placed at the height of its
 * quote and pushed down when the one above takes the room (like comments in
 * Google Docs). Also keeps the quoted passages highlighted in the text, with
 * the hovered thread's passage highlighted stronger; a thread without a
 * passage on show (on a whole decision, or inside a collapsed one) sits at
 * the top of what it is on and marks that instead (`thread-subject-active`). On narrow screens the CSS makes the
 * column a plain list under the text and the placement is skipped.
 */
export function MarginThreads(props: {
  text: () => HTMLElement | undefined;
  aspects: string[];
  /** Ids of the decisions in `text` (the Decisions page). */
  decisions?: string[];
  quoting: Quoting | null;
  onDone: () => void;
  empty?: string;
  /** Hide threads whose quote is not in the text, instead of placing them at the top of their aspect. */
  hideMissing?: boolean;
  /** Changes whenever the text is rendered again, so quotes are looked up anew. */
  rerenderKey: () => unknown;
}) {
  const comments = useComments();
  const threads = () => [...props.aspects.flatMap((a) => comments.threadsForAspect(a)), ...(props.decisions ?? []).flatMap((d) => comments.threadsForDecision(d))];
  const pending = () => {
    const q = props.quoting;
    if (!q) return null;
    return (q.kind === "text" ? props.aspects.includes(q.aspect) : props.decisions?.includes(q.decision)) ? q : null;
  };
  // The comment being written on the pending quote, a new one for every quote; once sent it is one of the threads.
  const writing = createMemo<{ quoting: Quoting; conversation: Conversation } | undefined>((prev) => {
    const quoting = pending();
    if (!quoting) return undefined;
    return prev?.quoting === quoting ? prev : { quoting, conversation: comments.newConversation() };
  });
  const conversations = () => comments.conversations(threads(), writing()?.conversation);
  let column: HTMLDivElement | undefined;

  // Cards in the column, by conversation, with what they quote.
  const cards = new Map<Conversation, { el: HTMLElement; anchor: Quoting }>();
  const ranges = new Map<Conversation, Range>();
  // What the cards without a passage on show are on, by conversation.
  const subjects = new Map<Conversation, HTMLElement>();
  let marked: HTMLElement | undefined;
  const [hovered, setHovered] = createSignal<Conversation | null>(null);

  const layout = () => {
    const text = props.text();
    if (!column || !text) return;
    ranges.clear();
    subjects.clear();
    const base = column.getBoundingClientRect().top;
    const placed = [...cards].map(([key, card]) => {
      const selector = holderSelector(card.anchor);
      const holder = text.matches(selector) ? text : text.querySelector<HTMLElement>(selector);
      const range = holder && card.anchor.quote ? findRange(holder, card.anchor.quote) : null;
      if (range) ranges.set(key, range);
      // Not found: the quote is in an aspect's details (on the main page) or the text was regenerated.
      card.el.hidden = !!props.hideMissing && !range;
      // Otherwise a quote no longer in the text sits at the top of its aspect; so does
      // a thread on a whole decision, and one whose quote is inside a collapsed decision.
      const shown = range && range.getClientRects().length > 0 ? range : holder;
      if (holder && shown === holder) subjects.set(key, holder);
      const want = shown?.getBoundingClientRect().top;
      return { card, want: want === undefined ? Infinity : want - base };
    }).filter(({ card }) => !card.el.hidden);
    setHighlights("mex-quote", [...ranges.values()], 1);
    highlightHovered();
    if (getComputedStyle(column).position === "static") {
      column.style.minHeight = "";
      return;
    }
    placed.sort((a, b) => a.want - b.want);
    let y = 0;
    for (const { card, want } of placed) {
      const top = Math.max(Number.isFinite(want) ? want : y, y);
      card.el.style.top = `${top}px`;
      y = top + card.el.offsetHeight + GAP;
    }
    column.style.minHeight = `${y}px`;
  };
  const highlightHovered = () => {
    const h = hovered();
    const subject = h ? subjects.get(h) : undefined;
    const range = h && !subject ? ranges.get(h) : undefined;
    setHighlights("mex-quote-active", range ? [range] : [], 2);
    marked?.classList.remove("thread-subject-active");
    marked = subject;
    marked?.classList.add("thread-subject-active");
  };

  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
  };
  // On a resize the cards are placed in the same frame: one sliding open or shut moves those below it frame by
  // frame, together (no transition of their own then, see styles.css). Other changes wait for the next frame.
  const resizes = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = 0;
    layout();
  });
  createEffect(() => {
    const text = props.text();
    if (text) resizes.observe(text);
  });
  createEffect(() => {
    props.rerenderKey();
    threads();
    pending();
    schedule();
  });
  createEffect(highlightHovered);
  onCleanup(() => {
    resizes.disconnect();
    cancelAnimationFrame(frame);
    setHighlights("mex-quote", []);
    setHighlights("mex-quote-active", []);
    marked?.classList.remove("thread-subject-active");
  });

  const card = (key: Conversation, anchor: Quoting) => (el: HTMLElement) => {
    cards.set(key, { el, anchor });
    resizes.observe(el);
    onCleanup(() => {
      cards.delete(key);
      resizes.unobserve(el);
      if (hovered() === key) setHovered(null);
      schedule();
    });
  };
  const hover = (key: Conversation) => ({ onMouseEnter: () => setHovered(key), onMouseLeave: () => setHovered(null) });

  return (
    <div class="margin" ref={column}>
      <Show when={threads().length === 0 && !pending() && props.empty}>
        <p class="muted margin-empty">{props.empty}</p>
      </Show>
      <For each={conversations()}>
        {(c) => {
          // A comment being written is on the quote pending when its card appears; the thread it becomes has the same quote.
          const quoting: Quoting = (c.thread()?.anchor as Quoting | undefined) ?? untrack(pending)!;
          const id = () => c.thread()?.id;
          const isCollapsed = () => id() !== undefined && collapsed().has(id()!);
          let cardEl: HTMLElement | undefined;
          // Its thread slides and fades into the head (styles.css, .margin-card); a long one takes a little longer.
          // The quote in the head goes from its three lines to one (or back) in the same timing, not at the end.
          const slide = createSlide(() => !isCollapsed(), {
            fade: true,
            duration: (d) => Math.min(250, Math.max(150, d / 1.2)),
            alongside: (way, timing) => {
              const quote = cardEl?.querySelector<HTMLElement>(".margin-quote");
              if (!quote) return [];
              const at = quote.getBoundingClientRect().height;
              const turning = quote.getAnimations().length > 0;
              for (const a of quote.getAnimations()) a.cancel();
              const own = quote.getBoundingClientRect().height; // its lines as it is now: up to three
              const line = parseFloat(getComputedStyle(quote).lineHeight);
              const from = turning ? at : way === "opening" ? line : own;
              const to = way === "opening" ? own : line;
              return from === to ? [] : [quote.animate({ height: [`${from}px`, `${to}px`] }, timing)];
            },
          });
          return (
            <div
              class="margin-card"
              // `collapsed` from the click (the chevron turns at once), `shut` once the thread is gone (the head takes its short form then).
              classList={{ collapsed: isCollapsed(), shut: !slide.mounted(), active: !c.thread() || hovered() === c }}
              ref={(el) => {
                cardEl = el;
                card(c, quoting)(el);
              }}
              {...hover(c)}
            >
              <Show
                when={c.thread()}
                fallback={
                  <div class="margin-card-head">
                    <span class="margin-quote">{cardLabel(quoting)}</span>
                  </div>
                }
              >
                {(t) => (
                  <button
                    class="margin-card-head"
                    onClick={() => {
                      slide.byClick();
                      toggleCollapsed(t().id);
                    }}
                    title={isCollapsed() ? "Expand" : "Collapse"}
                    aria-expanded={!isCollapsed()}
                  >
                    <span class="margin-quote">{cardLabel(quoting)}</span>
                    {/* Laid over the end of the quote while the card is closed (styles.css). */}
                    <span class="margin-summary" aria-hidden={!isCollapsed()}>
                      {threadSummary(t())}
                    </span>
                    <span class="margin-meta">
                      <span class="margin-chevron">
                        <ChevronDownIcon />
                      </span>
                    </span>
                  </button>
                )}
              </Show>
              {/* Stays mounted while it slides shut (slide.ts). */}
              <Show when={slide.mounted()}>
                <div class="margin-card-body" ref={slide.ref}>
                  <CommentThread
                    thread={c.thread()}
                    first={{
                      start: async (text) => {
                        await comments.start(quoting, text, c);
                        props.onDone();
                      },
                      cancel: props.onDone,
                    }}
                  />
                </div>
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}

/** `3 messages · waiting`. */
export function messageSummary(t: Thread): string {
  const n = t.messages.length;
  const waiting = t.messages.at(-1)?.author === "user";
  return `${n} ${n === 1 ? "message" : "messages"}${waiting ? " · waiting" : ""}`;
}

/** A card's summary of its thread: the messages, the changes it asks for, and whether it waits for the agent. */
export function threadSummary(t: Thread): string {
  const n = t.messages.length;
  const c = t.changes?.length ?? 0;
  const parts = [`${n} ${n === 1 ? "message" : "messages"}`];
  if (c > 0) parts.push(`${c} requested ${c === 1 ? "change" : "changes"}`);
  if (t.messages.at(-1)?.author === "user") parts.push("waiting");
  return parts.join(" · ");
}

/** Uses the CSS Custom Highlight API: no DOM changes, works across element boundaries; browsers without it show nothing. */
function setHighlights(name: string, ranges: Range[], priority = 0) {
  const css = (globalThis as any).CSS;
  if (!css?.highlights) return;
  if (ranges.length === 0) return css.highlights.delete(name);
  const highlight = new (globalThis as any).Highlight(...ranges);
  highlight.priority = priority; // over the tint of the sentence under the pointer (sentenceHover.ts)
  css.highlights.set(name, highlight);
}

/** Finds `quote` in the text of `root`, ignoring whitespace differences, diff tables and threads. */
function findRange(root: HTMLElement, quote: string): Range | null {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (closest(n, ".diff") || closest(n, ".margin") || closest(n, ".thread-ref") || closest(n, UNQUOTED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  // Normalised text with a map back to (node, offset) per character.
  const positions: Array<{ node: Text; offset: number }> = [];
  let normalised = "";
  let lastWasSpace = true;
  for (const node of nodes) {
    for (let i = 0; i < node.data.length; i++) {
      const ch = node.data[i];
      if (/\s/.test(ch)) {
        if (lastWasSpace) continue;
        lastWasSpace = true;
        normalised += " ";
      } else {
        lastWasSpace = false;
        normalised += ch;
      }
      positions.push({ node, offset: i });
    }
  }
  const needle = quote.replace(/\s+/g, " ").trim();
  const start = normalised.indexOf(needle);
  if (!needle || start < 0) return null;
  const from = positions[start];
  const to = positions[start + needle.length - 1];
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset + 1);
  return range;
}

function closest(node: Node | null, selector: string): Element | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return el?.closest(selector) ?? null;
}

export function threadCount(threads: Thread[]): string {
  return threads.length === 1 ? "1 comment" : `${threads.length} comments`;
}
