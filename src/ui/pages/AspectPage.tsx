import { For, Show, Switch, Match, createEffect } from "solid-js";
import { A, useLocation, useParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { Diff } from "../components/Diff.tsx";
import { TextThreads, useQuoteHighlights, useSelectionPopover } from "../components/TextComments.tsx";
import type { DiffRef } from "../../core/types.ts";

/** One aspect in full: summary, then details with embedded diffs, then its discussion. */
export function AspectPage() {
  const params = useParams<{ id: string }>();
  const review = useReview();
  const aspect = () => review()?.aspects.find((a) => a.id === params.id);
  const index = () => review()?.aspects.findIndex((a) => a.id === params.id) ?? -1;
  const neighbour = (offset: number) => {
    const i = index();
    return i >= 0 ? review()?.aspects[i + offset] : undefined;
  };

  // The router scrolls to `#section` links clicked inside the app, but on a
  // page load the aspect renders only after the review arrives. Once per link,
  // so the review reloading while the agent writes does not scroll back.
  const location = useLocation();
  let scrolledTo = "";
  createEffect(() => {
    const target = `${params.id}${location.hash}`;
    if (!aspect() || !location.hash || target === scrolledTo) return;
    const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (el) {
      el.scrollIntoView();
      scrolledTo = target;
    }
  });

  // Text selection inside the prose -> "Comment" popover -> composer in the Discussion section.
  let textRoot: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => textRoot);
  useQuoteHighlights(() => textRoot, aspect);
  createEffect(() => {
    if (selection.quoting()) setTimeout(() => document.querySelector(".discussion")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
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
            <div class="aspect-text" ref={textRoot} data-aspect={a().id} onMouseUp={selection.onMouseUp}>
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
            <selection.Popover />

            <section class="discussion">
              <h2>Discussion</h2>
              <TextThreads
                aspect={a().id}
                quoting={selection.quoting()}
                onDone={() => selection.setQuoting(null)}
                empty="Select any text above to ask about it, or press + on a line of code."
              />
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
