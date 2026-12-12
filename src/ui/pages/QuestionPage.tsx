import { Show, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { A, useParams, useSearchParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useQuestions } from "../questions.tsx";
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
 * The page that answers a question asked with the header's "+": the question,
 * then the agent's answer with the diffs and the code it refers to, shown as
 * it is written. Its text is discussed like an aspect's, in the margin.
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
export function QuestionPage() {
  const params = useParams<{ id: string }>();
  const review = useReview();
  const questions = useQuestions();
  const comments = useComments();
  const page = () => questions.pages().find((p) => p.id === params.id);
  const [retrying, setRetrying] = createSignal(false);
  const retry = async () => {
    setRetrying(true);
    await questions.retry(params.id).catch(() => {});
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
    }),
  );

  let root: HTMLDivElement | undefined;
  let textRoot: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => root);
  // The file sits where the comments are: a comment being started on the text, a passage the agent
  // is asked about, and a thread asked for from the list of conversations, take the half back so that
  // they are on show. Only at the moment either begins: a file opened while the comment is written stays open.
  createEffect(
    on([selection.quoting, selection.asked, focusRequest], ([quoting, asked, request], was) => {
      const focused = request?.anchor;
      const started = quoting || asked !== (was?.[1] ?? 0);
      if (search.file && (started || (focused?.kind === "text" && focused.aspect === params.id))) openFile(undefined);
    }),
  );

  return (
    <Show when={questions() && review()} fallback={<p class="muted">Loading…</p>}>
      <Show
        when={page()}
        fallback={
          <p class="muted">
            No such page in this round. <A href={review.link("/")}>Back to the review</A>
          </p>
        }
      >
        {(p) => (
          <article class="aspect-page question-page">
            <h1>{p().title}</h1>
            {/* The question as asked, unless it is all the title says. */}
            <Show when={p().question !== p().title}>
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
                    <Show when={questions()?.canAsk}>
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
                empty={comments.readOnly() ? "No comments were left." : "Select any text to ask about it, or click a line number in a diff (drag along them for several lines)."}
              />
            </div>
            <selection.Popover />
          </article>
        )}
      </Show>
    </Show>
  );
}
