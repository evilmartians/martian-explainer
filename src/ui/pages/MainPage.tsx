import { For, Show } from "solid-js";
import { A } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { MarginThreads, threadCount, useSelectionPopover } from "../components/TextComments.tsx";
import { AspectProblems } from "../components/AspectProblems.tsx";

/**
 * The list of aspects: each question followed by its summary. Text in a
 * summary can be commented on; the threads sit in the margin beside the
 * cards. Threads on an aspect's details stay on the aspect page; the card's
 * footer counts them along with the rest.
 */
export function MainPage() {
  const review = useReview();
  const comments = useComments();
  let root: HTMLDivElement | undefined;
  let list: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => root);
  // Once the agent is in its `mex wait` loop it has finished writing, so a
  // missing file (e.g. a misnamed one) does not keep the indicator forever.
  const inProgress = () => review.isLatest() && (review()?.pending.length ?? 0) > 0 && !comments.state()?.agentConnected;

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="with-margin" ref={root}>
          <div class="aspects" ref={list}>
            <Show when={r().aspects.length === 0 && !inProgress()}>
              <p class="muted">No aspects yet. They appear here as the agent writes them.</p>
            </Show>
            <For each={r().aspects}>
              {(aspect) => (
                <article class="aspect-card" data-aspect={aspect.id}>
                  <h2>
                    <A href={review.link(`/aspects/${aspect.id}`)}>{aspect.question}</A>
                  </h2>
                  <Show when={aspect.problems} fallback={<div class="prose" innerHTML={aspect.summaryHtml} />}>
                    {(problems) => <AspectProblems problems={problems()} />}
                  </Show>
                  <div class="aspect-card-footer">
                    <A class="more" href={review.link(`/aspects/${aspect.id}`)}>
                      Details →
                    </A>
                    <Show when={comments.threadsForAspect(aspect.id).length > 0}>
                      <span class="muted">{threadCount(comments.threadsForAspect(aspect.id))}</span>
                    </Show>
                  </div>
                </article>
              )}
            </For>
            <Show when={inProgress()}>
              <div class="in-progress">
                Review is in progress…{" "}
                <span class="muted">
                  {r().pending.length} more {r().pending.length === 1 ? "aspect" : "aspects"} to write
                </span>
              </div>
            </Show>
          </div>
          <MarginThreads
            text={() => list}
            aspects={r().aspects.map((a) => a.id)}
            quoting={selection.quoting()}
            onDone={() => selection.setQuoting(null)}
            rerenderKey={review}
            hideMissing
          />
          <selection.Popover />
        </div>
      )}
    </Show>
  );
}
