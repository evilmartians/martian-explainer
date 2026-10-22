import { For, Show } from "solid-js";
import { A } from "@solidjs/router";
import { useReview } from "../review.tsx";

/** The list of aspects: each question followed by its summary. */
export function MainPage() {
  const review = useReview();
  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="aspects">
          <Show when={r().aspects.length === 0}>
            <p class="muted">No aspects yet. They appear here as the agent writes them.</p>
          </Show>
          <For each={r().aspects}>
            {(aspect) => (
              <article class="aspect-card">
                <h2>
                  <A href={`/aspects/${aspect.id}`}>{aspect.question}</A>
                </h2>
                <div class="prose" innerHTML={aspect.summaryHtml} />
                <A class="more" href={`/aspects/${aspect.id}`}>
                  Details →
                </A>
              </article>
            )}
          </For>
        </div>
      )}
    </Show>
  );
}
