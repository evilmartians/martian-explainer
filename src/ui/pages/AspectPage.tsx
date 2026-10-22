import { For, Show, Switch, Match, createSignal, createEffect, onCleanup } from "solid-js";
import { A, useParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { Diff } from "../components/Diff.tsx";
import { CommentComposer, CommentThread } from "../components/CommentThread.tsx";
import type { DiffRef, TextAnchor } from "../../core/types.ts";

/** One aspect in full: summary, then details with embedded diffs, then its discussion. */
export function AspectPage() {
  const params = useParams<{ id: string }>();
  const review = useReview();
  const comments = useComments();
  const aspect = () => review()?.aspects.find((a) => a.id === params.id);
  const index = () => review()?.aspects.findIndex((a) => a.id === params.id) ?? -1;
  const neighbour = (offset: number) => {
    const i = index();
    return i >= 0 ? review()?.aspects[i + offset] : undefined;
  };
  const threads = () => comments.threadsForAspect(params.id);

  // Text selection inside the prose -> "Comment" popover -> composer with the quote.
  let textRoot!: HTMLDivElement;
  const [popover, setPopover] = createSignal<{ quote: string; x: number; y: number } | null>(null);
  const [quote, setQuote] = createSignal<string | null>(null);
  const onMouseUp = () => {
    setTimeout(() => {
      const sel = window.getSelection();
      const text = sel?.toString().replace(/\s+/g, " ").trim() ?? "";
      if (!sel || sel.isCollapsed || !text || !textRoot.contains(sel.anchorNode) || !textRoot.contains(sel.focusNode)) {
        return setPopover(null);
      }
      if (closest(sel.anchorNode, ".diff")) return setPopover(null); // diff lines have their own buttons
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      setPopover({ quote: text.slice(0, 500), x: rect.left + rect.width / 2 + window.scrollX, y: rect.top + window.scrollY });
    });
  };
  const startQuote = () => {
    setQuote(popover()!.quote);
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    setTimeout(() => document.querySelector(".discussion")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  // Highlight the quoted passages of existing threads.
  createEffect(() => {
    aspect(); // re-run when the content re-renders
    const quotes = threads().map((t) => (t.anchor as TextAnchor).quote);
    highlightQuotes(textRoot, quotes);
  });
  onCleanup(() => highlightQuotes(null, []));

  const [note, setNote] = createSignal("");
  const [regenerating, setRegenerating] = createSignal(false);
  const regenerate = async () => {
    setRegenerating(true);
    await comments.regenerate(params.id, note().trim());
    setNote("");
  };
  createEffect(() => {
    aspect(); // the file was rewritten
    setRegenerating(false);
  });

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      <Show when={aspect()} fallback={<p class="muted">No such aspect.</p>}>
        {(a) => (
          <article class="aspect-page">
            <p class="breadcrumbs">
              <A href="/">Review</A> / {a().question}
            </p>
            <h1>{a().question}</h1>
            <div class="aspect-text" ref={textRoot} onMouseUp={onMouseUp}>
              <div class="prose summary" innerHTML={a().summaryHtml} />
              <Show when={a().details.length > 0}>
                <hr />
                <For each={a().details}>
                  {(block) => (
                    <Switch>
                      <Match when={block.type === "html" && block}>
                        {(b) => <div class="prose" innerHTML={b().html} />}
                      </Match>
                      <Match when={block.type === "diff" && block}>
                        {(b) => (
                          <Show when={b().file} fallback={<MissingDiff ref={b().ref} />}>
                            {(file) => <Diff file={file()} embedded />}
                          </Show>
                        )}
                      </Match>
                    </Switch>
                  )}
                </For>
              </Show>
            </div>
            <Show when={popover()}>
              {(p) => (
                <button class="selection-popover" style={{ left: `${p().x}px`, top: `${p().y}px` }} onMouseDown={(e) => e.preventDefault()} onClick={startQuote}>
                  Comment
                </button>
              )}
            </Show>

            <section class="discussion">
              <h2>Discussion</h2>
              <Show when={threads().length === 0 && !quote()}>
                <p class="muted">Select any text above to ask about it, or press + on a line of code.</p>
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
                        await comments.start({ kind: "text", aspect: params.id, quote: q() }, text);
                        setQuote(null);
                      }}
                      onCancel={() => setQuote(null)}
                    />
                  </div>
                )}
              </Show>
            </section>

            <section class="regenerate">
              <h2>Regenerate this aspect</h2>
              <p class="muted">Asks the agent to rewrite this aspect. Add a note to steer it; fold what works into aspects.md.</p>
              <form
                class="regenerate-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void regenerate();
                }}
              >
                <input type="text" placeholder="Optional note, e.g. shorter, focus on the migration" value={note()} onInput={(e) => setNote(e.currentTarget.value)} />
                <button type="submit" class="button" disabled={regenerating() || !comments.state()?.agentConnected}>
                  {regenerating() ? "Regenerating…" : "Regenerate"}
                </button>
              </form>
              <Show when={!comments.state()?.agentConnected}>
                <p class="muted">The agent is not listening right now.</p>
              </Show>
            </section>

            <nav class="aspect-nav">
              <Show when={neighbour(-1)}>{(p) => <A href={`/aspects/${p().id}`}>← {p().question}</A>}</Show>
              <span />
              <Show when={neighbour(1)}>{(n) => <A href={`/aspects/${n().id}`}>{n().question} →</A>}</Show>
            </nav>
          </article>
        )}
      </Show>
    </Show>
  );
}

function closest(node: Node | null, selector: string): Element | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return el?.closest(selector) ?? null;
}

/**
 * Marks every occurrence of the quotes inside `root` with the CSS Custom
 * Highlight API (no DOM changes, so it survives re-renders and works across
 * element boundaries). Browsers without the API simply show no highlight.
 */
function highlightQuotes(root: HTMLElement | null, quotes: string[]) {
  const css = (globalThis as any).CSS;
  if (!css?.highlights) return;
  if (!root) return css.highlights.delete("mex-quote");
  const ranges = quotes.map((q) => findRange(root, q)).filter((r): r is Range => r !== null);
  css.highlights.set("mex-quote", new (globalThis as any).Highlight(...ranges));
}

/** Finds `quote` in the text of `root`, ignoring whitespace differences and diff tables. */
function findRange(root: HTMLElement, quote: string): Range | null {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (closest(n, ".diff") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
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

function MissingDiff(props: { ref: DiffRef }) {
  const range = () => (props.ref.from !== undefined ? `:${props.ref.from}-${props.ref.to}` : "");
  return (
    <div class="diff-missing">
      <code>
        @diff {props.ref.path}
        {range()}
      </code>{" "}
      does not match anything in the diff.
    </div>
  );
}
