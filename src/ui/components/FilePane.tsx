import { For, Show, createEffect, createMemo, createResource } from "solid-js";
import { A } from "@solidjs/router";
import type { ProjectFile } from "../../core/types.ts";
import { useReview } from "../review.tsx";
import { fileAnchor } from "./Diff.tsx";
import { ChevronRightIcon, XmarkIcon } from "../icons.tsx";

/**
 * A file of the project beside a question page, opened by a file name in the
 * page: the whole file as it is now, at the lines the name came with. Lines
 * the change added are marked, and the header leads to the file's diff.
 *
 * Stacked with the text in a narrow window it can be folded to its header,
 * which then stays at the bottom of the window and unfolds it.
 */
export function FilePane(props: { file: string; lines?: string; folded?: boolean; onUnfold?: () => void; onClose: () => void }) {
  const review = useReview();
  const [source] = createResource(
    () => ({ file: props.file, round: review()?.round.id }),
    async ({ file, round }): Promise<ProjectFile | null> => {
      const res = await fetch(`/api/file?${new URLSearchParams({ path: file, ...(round ? { round } : {}) })}`);
      return res.ok ? res.json() : null;
    },
  );
  const range = () => {
    const m = props.lines?.match(/^(\d+)(?:-(\d+))?$/);
    return m ? { from: Number(m[1]), to: Number(m[2] ?? m[1]) } : null;
  };
  const diffFile = () => review()?.diff.find((f) => f.path === props.file);
  const added = createMemo(() => new Set(diffFile()?.hunks.flatMap((h) => h.lines.flatMap((l) => (l.kind === "add" && l.newNumber !== null ? [l.newNumber] : []))) ?? []));
  let body: HTMLDivElement | undefined;
  // The lines asked for come into view, a little below the top; without any the file starts at its top.
  createEffect(() => {
    const r = range();
    if (!source() || !body || props.folded) return;
    const row = r ? body.querySelector<HTMLElement>(`[data-line="${r.from}"]`) : null;
    body.scrollTop = row ? Math.max(0, row.offsetTop - 60) : 0;
  });

  return (
    <aside class="file-pane" classList={{ folded: props.folded }} aria-label={`File ${props.file}`}>
      <header class="diff-header">
        <button class="panel-bar file-bar" aria-expanded="false" onClick={props.onUnfold} title="Show the file">
          <ChevronRightIcon />
        </button>
        <span class="diff-path">{props.file}</span>
        <Show when={range()}>{(r) => <span class="muted snippet-range">{r().from === r().to ? `line ${r().from}` : `lines ${r().from}–${r().to}`}</span>}</Show>
        <span class="file-pane-actions">
          <Show when={diffFile()}>
            <A class="diff-open" href={review.link(`/code#${fileAnchor(props.file)}`)}>
              Open in Code
            </A>
          </Show>
          <button class="icon-button" onClick={props.onClose} title="Close the file" aria-label="Close the file">
            <XmarkIcon />
          </button>
        </span>
      </header>
      <div class="file-pane-body" ref={body}>
        <Show when={!source.loading} fallback={<p class="muted file-pane-note">Loading…</p>}>
          <Show when={source()} fallback={<p class="muted file-pane-note">This file is not in the project as it is now.</p>}>
            {(s) => (
              <table class="diff-table">
                <colgroup>
                  <col class="col-num" />
                  <col />
                </colgroup>
                <tbody>
                  <For each={s().lines}>
                    {(html, i) => (
                      <tr class="line" classList={{ add: added().has(i() + 1), target: !!range() && i() + 1 >= range()!.from && i() + 1 <= range()!.to }} data-line={i() + 1}>
                        <td class="num">{i() + 1}</td>
                        <td class="code" innerHTML={html || "\n"} />
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            )}
          </Show>
        </Show>
      </div>
    </aside>
  );
}
