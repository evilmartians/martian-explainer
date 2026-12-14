import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { A, useParams, useSearchParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { OTHER_TITLE, useSlices, type SliceItem } from "../slices.tsx";
import { OTHER_ID } from "../../core/slice.ts";
import { fileAnchor } from "../components/Diff.tsx";
import { useComments } from "../comments.tsx";
import { Details } from "../components/Details.tsx";
import { FilePane } from "../components/FilePane.tsx";
import { focusRequest } from "../threadFocus.ts";
import { MarginThreads, useSelectionPopover } from "../components/TextComments.tsx";
import { ChevronRightIcon } from "../icons.tsx";

type Panel = "text" | "file";
/** The width at which the side panel goes under the text (the same as in styles.css). */
const STACKED = "(max-width: 1180px)";

/**
 * The page of a slice (its "Review" tab): what the slice is to explain, then
 * the agent's text with the diffs and the code it refers to, shown as it is
 * written. Its text is discussed like an aspect's, in the margin. The slice's
 * part of the diff is its other tab (the Code page under `/slices/<id>/code`).
 * "Other", what the named slices leave out, has no written page: see `OtherPage`.
 *
 * A file name in the page (in the text, in the header of a snippet or a diff)
 * opens that file in the side panel, in place of the margin and as wide as it,
 * so the text keeps its width: `?file=<path>&lines=<from>-<to>`, so Back closes
 * it and the link can be kept. Commenting on the text closes the file, so the
 * comment is written in sight.
 *
 * In a window too narrow for the two side by side (the width at which the margin
 * goes under the text) they are stacked and one of them is folded to its bar:
 * the file opens over the text, and either bar brings its panel back.
 */
export function SlicePage() {
  const params = useParams<{ id: string }>();
  const review = useReview();
  const slices = useSlices();
  const comments = useComments();
  const page = () => slices.pages().find((p) => p.id === params.id);
  const [retrying, setRetrying] = createSignal(false);
  const retry = async () => {
    setRetrying(true);
    await slices.retry(params.id).catch(() => {});
    setRetrying(false);
  };

  const [search, setSearch] = useSearchParams<{ file?: string; lines?: string }>();
  const openFile = (file: string | undefined, lines?: string) => setSearch({ file, lines });
  // The header of a diff is the Diff component's own: its file name opens the file here too.
  const onTextClick = (e: MouseEvent) => {
    const name = (e.target as Element).closest?.(".diff.embedded .diff-path");
    const file = name?.closest<HTMLElement>("[data-path]")?.dataset.path;
    if (file) openFile(file);
    // The same name again changes nothing in the address, but still asks for the file.
    if (file || (e.target as Element).closest?.("a.file-link")) show("file");
  };

  // Which of the two panels is unfolded when they are stacked; side by side both are.
  const [shown, show] = createSignal<Panel>("file");
  createEffect(on(() => [search.file, search.lines], () => show("file"), { defer: true }));
  const narrow = window.matchMedia(STACKED);
  const [stacked, setStacked] = createSignal(narrow.matches);
  const onNarrow = () => setStacked(narrow.matches);
  narrow.addEventListener("change", onNarrow);
  onCleanup(() => narrow.removeEventListener("change", onNarrow));
  // The folded text leaves a short page: where it was read is kept while it is in sight, and it comes
  // back there however it is unfolded (its bar, the file closed, a wider window).
  const folded = createMemo(() => stacked() && !!search.file && shown() === "file");
  let textScroll = 0;
  const onScroll = () => {
    if (!folded()) textScroll = window.scrollY;
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onCleanup(() => window.removeEventListener("scroll", onScroll));
  createEffect(
    on(folded, (now, was) => {
      if (was && !now) window.scrollTo(0, textScroll);
      // The file that took the text's place starts at the top of the window, whatever is above the two (the ribbon, the title).
      if (now && !was) requestAnimationFrame(() => folded() && root?.scrollIntoView({ block: "start" }));
    }),
  );

  let root: HTMLDivElement | undefined;
  let textRoot: HTMLDivElement | undefined;
  // The file sits where the comments are: a comment being started on the text, a passage the agent
  // is asked about, and a thread asked for from the list of conversations, take the half back so that
  // they are on show. Only at the moment either begins: a file opened while the comment is written stays open.
  const closeFile = () => search.file && openFile(undefined);
  const selection = useSelectionPopover(() => root, { onStart: closeFile });
  createEffect(
    on(focusRequest, (request) => {
      const focused = request?.anchor;
      if (focused?.kind === "text" && focused.aspect === params.id) closeFile();
    }),
  );

  return (
    <Show when={slices() && review()} fallback={<p class="muted">Loading…</p>}>
      <Show
        when={page()}
        fallback={
          <Show
            when={params.id === OTHER_ID && slices.item(OTHER_ID)}
            fallback={
              <p class="muted">
                No such slice in this round. <A href={review.link("/")}>Back to the review</A>
              </p>
            }
          >
            {(other) => <OtherPage item={other()} />}
          </Show>
        }
      >
        {(p) => (
          <article class="aspect-page question-page">
            <h1>{p().title}</h1>
            {/* The question as the reviewer asked it, unless it is all the title says. Not what the agent named a slice with: that is its brief to the writer. */}
            <Show when={!p().proposed && p().question !== p().title}>
              <blockquote class="question-asked">{p().question}</blockquote>
            </Show>
            <div class="with-margin" classList={{ "file-open": !!search.file, "file-shown": shown() === "file" }} ref={root}>
              <Show when={search.file}>
                <button class="panel-bar text-bar" aria-expanded="false" onClick={() => show("text")} title="Show the text">
                  <ChevronRightIcon />
                  <span class="panel-bar-title">{p().title}</span>
                </button>
              </Show>
              <div class="text-panel">
                <div class="aspect-text" ref={textRoot} data-aspect={p().id} onClick={onTextClick}>
                  <Details blocks={p().details} />
                </div>
                <Show when={p().status === "writing"}>
                  <div class="in-progress question-status" role="status">
                    <span class="spinner" aria-hidden="true" />
                    <div>
                      <strong>{p().details.length > 0 ? "The agent is writing this page." : "The agent is looking into the code."}</strong>{" "}
                      <span class="muted">{p().activity ?? (p().details.length > 0 ? "The rest appears here as it is written." : "The page appears here as it is written; you can go on with the review meanwhile.")}</span>
                    </div>
                  </div>
                </Show>
                <Show when={p().status === "failed"}>
                  <div class="in-progress stopped question-status" role="status">
                    <div>
                      <strong>The agent could not write this page.</strong> <span class="muted">{p().error}</span>
                    </div>
                    <Show when={slices()?.canAsk}>
                      <button class="button" onClick={() => void retry()} disabled={retrying()}>
                        Try again
                      </button>
                    </Show>
                  </div>
                </Show>
              </div>
              <Show when={search.file}>{(file) => <FilePane file={file()} lines={search.lines} folded={stacked() && shown() !== "file"} onUnfold={() => show("file")} onClose={() => openFile(undefined)} />}</Show>
              <MarginThreads
                text={() => textRoot}
                aspects={[p().id]}
                quoting={selection.quoting()}
                onDone={() => selection.setQuoting(null)}
                rerenderKey={page}
                empty={comments.readOnly() ? "No comments were left." : undefined}
              />
            </div>
            <selection.Popover />
          </article>
        )}
      </Show>
    </Show>
  );
}

/** The page of "Other": nobody wrote it, it says what the slice is and lists its files. */
function OtherPage(props: { item: SliceItem }) {
  const review = useReview();
  const code = (hash = "") => review.link(`/slices/${OTHER_ID}/code${hash}`);
  return (
    <article class="aspect-page question-page">
      <h1>{OTHER_TITLE}</h1>
      <p>
        Changes not covered by the other slices. <A href={code()}>See them as a diff</A>
      </p>
      <ul class="slice-files">
        <For each={props.item.diff}>
          {(file) => (
            <li>
              <A href={code(`#${fileAnchor(file.path)}`)}>
                <code>{file.path}</code>
              </A>{" "}
              <span class="add">+{file.additions}</span> <span class="del">−{file.deletions}</span>
            </li>
          )}
        </For>
      </ul>
    </article>
  );
}
