import { For, Show } from "solid-js";
import { useSearchParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { Diff, fileAnchor, type DiffMode } from "../components/Diff.tsx";

/**
 * The whole diff of the round, GitHub-like, with a file list on top.
 * `?mode=split` switches the view; in an incremental round `?diff=full` shows
 * the whole change instead of the changes since the previous round.
 */
export function CodePage() {
  const review = useReview();
  const [params, setParams] = useSearchParams<{ mode?: string; diff?: string }>();
  const mode = (): DiffMode => (params.mode === "split" ? "split" : "unified");
  const setMode = (m: DiffMode) => setParams({ mode: m === "unified" ? undefined : m });
  const incremental = () => review()?.round.kind === "incremental";
  const whole = () => incremental() && params.diff === "full";
  const files = () => (whole() ? review()?.fullDiff : review()?.diff) ?? [];
  const totals = () => {
    const list = files();
    return {
      files: list.length,
      additions: list.reduce((n, f) => n + f.additions, 0),
      deletions: list.reduce((n, f) => n + f.deletions, 0),
    };
  };

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="code-page">
          <div class="code-toolbar">
            <Show when={incremental()}>
              <div class="segmented">
                <button classList={{ active: !whole() }} onClick={() => setParams({ diff: undefined })}>
                  Since round {Number(r().round.since)}
                </button>
                <button classList={{ active: whole() }} onClick={() => setParams({ diff: "full" })}>
                  Whole change
                </button>
              </div>
            </Show>
            <span class="code-totals">
              {totals().files} files changed, <span class="add">+{totals().additions}</span>{" "}
              <span class="del">−{totals().deletions}</span>
            </span>
            <div class="segmented">
              <button classList={{ active: mode() === "unified" }} onClick={() => setMode("unified")}>
                Unified
              </button>
              <button classList={{ active: mode() === "split" }} onClick={() => setMode("split")}>
                Split
              </button>
            </div>
          </div>
          <ul class="file-list">
            <For each={files()}>
              {(file) => (
                <li>
                  <a href={`#${fileAnchor(file.path)}`}>{file.path}</a>
                  <span class="stat">
                    <span class="add">+{file.additions}</span> <span class="del">−{file.deletions}</span>
                  </span>
                </li>
              )}
            </For>
          </ul>
          <Show when={whole()}>
            <p class="muted">The whole change as of this round. Comments are made on the changes since round {Number(r().round.since)}.</p>
          </Show>
          <For each={files()}>{(file) => <Diff file={file} mode={mode()} wholeChange={whole()} />}</For>
        </div>
      )}
    </Show>
  );
}
