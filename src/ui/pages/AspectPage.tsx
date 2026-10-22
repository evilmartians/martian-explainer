import { For, Show, Switch, Match, createSignal, createEffect } from "solid-js";
import { A, useParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { Diff } from "../components/Diff.tsx";
import { TextThreads, useQuoteHighlights, useSelectionPopover } from "../components/TextComments.tsx";
import type { DiffRef } from "../../core/types.ts";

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

  // Text selection inside the prose -> "Comment" popover -> composer in the Discussion section.
  let textRoot: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => textRoot);
  useQuoteHighlights(() => textRoot, aspect);
  createEffect(() => {
    if (selection.quoting()) setTimeout(() => document.querySelector(".discussion")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  });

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
