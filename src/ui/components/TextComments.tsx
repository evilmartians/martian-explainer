// Comments on aspect text: select a passage -> "Comment" popover -> a thread
// anchored by {aspect, quote}. Used by the main page (summaries) and the
// aspect page (summary + details); a thread shows wherever its quote appears.

import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { TextAnchor, Thread } from "../../core/types.ts";
import { useComments } from "../comments.tsx";
import { CommentComposer, CommentThread } from "./CommentThread.tsx";

export interface Quoting {
  aspect: string;
  quote: string;
}

/**
 * Watches text selection inside `root`. Elements carrying `data-aspect` tell
 * which aspect a selection belongs to. Returns the popover element to render
 * and the selection the user confirmed.
 */
export function useSelectionPopover(root: () => HTMLElement | undefined) {
  const comments = useComments();
  const [popover, setPopover] = createSignal<(Quoting & { x: number; y: number }) | null>(null);
  const [quoting, setQuoting] = createSignal<Quoting | null>(null);

  const onMouseUp = () => {
    setTimeout(() => {
      const el = root();
      const sel = window.getSelection();
      const text = sel?.toString().replace(/\s+/g, " ").trim() ?? "";
      const aspect = closest(sel?.anchorNode ?? null, "[data-aspect]")?.getAttribute("data-aspect");
      if (!el || !sel || sel.isCollapsed || !text || !aspect || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) {
        return setPopover(null);
      }
      if (comments.readOnly() || closest(sel.anchorNode, ".diff") || closest(sel.anchorNode, ".thread")) return setPopover(null);
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      setPopover({ aspect, quote: text.slice(0, 500), x: rect.left + rect.width / 2 + window.scrollX, y: rect.top + window.scrollY });
    });
  };
  const confirm = () => {
    const p = popover()!;
    setQuoting({ aspect: p.aspect, quote: p.quote });
    setPopover(null);
    window.getSelection()?.removeAllRanges();
  };

  const Popover = () => (
    <Show when={popover()}>
      {(p) => (
        <button class="selection-popover" style={{ left: `${p().x}px`, top: `${p().y}px` }} onMouseDown={(e) => e.preventDefault()} onClick={confirm}>
          Comment
        </button>
      )}
    </Show>
  );

  return { onMouseUp, Popover, quoting, setQuoting };
}

/** The text threads of one aspect plus the composer for a pending quote. */
export function TextThreads(props: { aspect: string; quoting: Quoting | null; onDone: () => void; empty?: string }) {
  const comments = useComments();
  const threads = () => comments.threadsForAspect(props.aspect);
  const quote = () => (props.quoting?.aspect === props.aspect ? props.quoting.quote : null);
  return (
    <>
      <Show when={threads().length === 0 && !quote() && props.empty}>
        <p class="muted">{props.empty}</p>
      </Show>
      <For each={threads()}>
        {(t) => (
          <div class="text-thread">
            <blockquote class="quote">{(t.anchor as TextAnchor).quote}</blockquote>
            <CommentThread thread={t} />
          </div>
        )}
      </For>
      <Show when={quote()}>
        {(q) => (
          <div class="text-thread">
            <blockquote class="quote">{q()}</blockquote>
            <CommentComposer
              autofocus
              onSubmit={async (text) => {
                await comments.start({ kind: "text", aspect: props.aspect, quote: q() }, text);
                props.onDone();
              }}
              onCancel={props.onDone}
            />
          </div>
        )}
      </Show>
    </>
  );
}

/**
 * Keeps the quoted passages of existing threads highlighted inside `root`
 * (every `[data-aspect]` element in it) while the component is mounted.
 * Uses the CSS Custom Highlight API: no DOM changes, works across element
 * boundaries; browsers without it show nothing.
 */
export function useQuoteHighlights(root: () => HTMLElement | undefined, rerenderKey: () => unknown) {
  const comments = useComments();
  createEffect(() => {
    rerenderKey();
    const el = root();
    const all = comments.state()?.threads ?? [];
    if (!el) return;
    const ranges: Range[] = [];
    const holders = [...(el.matches("[data-aspect]") ? [el] : []), ...el.querySelectorAll<HTMLElement>("[data-aspect]")];
    for (const holder of holders) {
      const aspect = holder.getAttribute("data-aspect")!;
      for (const t of all) {
        if (t.anchor.kind !== "text" || t.anchor.aspect !== aspect) continue;
        const r = findRange(holder, t.anchor.quote);
        if (r) ranges.push(r);
      }
    }
    setHighlights(ranges);
  });
  onCleanup(() => setHighlights([]));
}

function setHighlights(ranges: Range[]) {
  const css = (globalThis as any).CSS;
  if (!css?.highlights) return;
  if (ranges.length === 0) return css.highlights.delete("mex-quote");
  css.highlights.set("mex-quote", new (globalThis as any).Highlight(...ranges));
}

/** Finds `quote` in the text of `root`, ignoring whitespace differences, diff tables and threads. */
function findRange(root: HTMLElement, quote: string): Range | null {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (closest(n, ".diff") || closest(n, ".text-thread") || closest(n, ".thread-ref") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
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
