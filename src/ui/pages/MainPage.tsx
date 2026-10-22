import { For, Show } from "solid-js";
import { A } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { TextThreads, threadCount, useQuoteHighlights, useSelectionPopover } from "../components/TextComments.tsx";

/**
 * The list of aspects: each question followed by its summary. Text in a
 * summary can be commented on; the threads sit under the card and are the
 * same threads the aspect page shows.
 */
export function MainPage() {
  const review = useReview();
  const comments = useComments();
  let root: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => root);
  useQuoteHighlights(() => root, review);

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="aspects" ref={root} onMouseUp={selection.onMouseUp}>
          <Show when={r().aspects.length === 0}>
            <p class="muted">No aspects yet. They appear here as the agent writes them.</p>
          </Show>
          <For each={r().aspects}>
            {(aspect) => (
              <article class="aspect-card" data-aspect={aspect.id}>
                <h2>
                  <A href={`/aspects/${aspect.id}`}>{aspect.question}</A>
                </h2>
                <div class="prose" innerHTML={aspect.summaryHtml} />
                <div class="aspect-card-footer">
                  <A class="more" href={`/aspects/${aspect.id}`}>
                    Details →
                  </A>
                  <Show when={comments.threadsForAspect(aspect.id).length > 0}>
                    <span class="muted">{threadCount(comments.threadsForAspect(aspect.id))}</span>
                  </Show>
                </div>
                <div class="card-threads">
                  <TextThreads aspect={aspect.id} quoting={selection.quoting()} onDone={() => selection.setQuoting(null)} />
                </div>
              </article>
            )}
          </For>
          <selection.Popover />
        </div>
      )}
    </Show>
  );
}
