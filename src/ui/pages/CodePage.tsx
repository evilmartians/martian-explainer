import { For, Show } from "solid-js";
import { useSearchParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { Diff, type DiffMode } from "../components/Diff.tsx";

/** The whole diff, GitHub-like, with a file list on top. `?mode=split` switches the view. */
export function CodePage() {
  const review = useReview();
  const [params, setParams] = useSearchParams<{ mode?: string }>();
  const mode = (): DiffMode => (params.mode === "split" ? "split" : "unified");
  const setMode = (m: DiffMode) => setParams({ mode: m === "unified" ? undefined : m });
  const totals = () => {
    const files = review()?.diff ?? [];
    return {
      files: files.length,
      additions: files.reduce((n, f) => n + f.additions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    };
  };

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="code-page">
          <div class="code-toolbar">
            <span>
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
            <For each={r().diff}>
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
          <For each={r().diff}>{(file) => <Diff file={file} mode={mode()} />}</For>
        </div>
      )}
    </Show>
  );
}

export function fileAnchor(path: string): string {
  return "file-" + path.replace(/[^a-zA-Z0-9]+/g, "-");
}
