import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { A } from "@solidjs/router";
import type { ProjectFile } from "../../core/types.ts";
import { useReview } from "../review.tsx";
import { fileAnchor } from "./Diff.tsx";
import { ChevronRightIcon, XmarkIcon } from "../icons.tsx";
import { endpoint } from "../address.ts";

/**
 * A file of the project beside a slice's page, opened by a file name in the
 * page: the whole file as it is now, at the lines the name came with. Lines
 * the change added are marked, and the header leads to the file's diff.
 *
 * Stacked with the text in a narrow window it can be folded to its header,
 * which then stays at the bottom of the window and unfolds it.
 */
export function FilePane(props: { file: string; lines?: string; folded?: boolean; onUnfold?: () => void; onClose: () => void }) {
  const review = useReview();
  // Not a resource: the file is read again when the reviewer comes back to the window (it may have been
  // edited meanwhile), and what is shown stays as it is unless the file has changed.
  const [source, setSource] = createSignal<ProjectFile | null | undefined>(undefined, { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  const wanted = () => ({ file: props.file, round: review()?.round.id });
  let loads = 0;
  const load = async () => {
    const mine = ++loads;
    const { file, round } = wanted();
    const answer = await fetch(endpoint(`file?${new URLSearchParams({ path: file, ...(round ? { round } : {}) })}`))
      .then(async (res) => (res.ok ? ((await res.json()) as ProjectFile) : res.status === 404 ? null : undefined))
      .catch(() => undefined);
    // Only the answer to the last request counts: an earlier one that comes later holds an older file.
    if (mine !== loads) return;
    // No answer (the server is gone, or failed): the file that is shown stays; with none shown there is none to show.
    if (answer !== undefined || source() === undefined) setSource(answer ?? null);
  };
  createEffect(
    on(createMemo(() => `${props.file}\n${review()?.round.id}`), () => {
      setSource(undefined);
      void load();
    }),
  );
  const onFocus = () => void load();
  window.addEventListener("focus", onFocus);
  onCleanup(() => window.removeEventListener("focus", onFocus));
  const range = () => {
    const m = props.lines?.match(/^(\d+)(?:-(\d+))?$/);
    return m ? { from: Number(m[1]), to: Number(m[2] ?? m[1]) } : null;
  };
  const diffFile = () => review()?.diff.find((f) => f.path === props.file);
  const added = createMemo(() => new Set(diffFile()?.hunks.flatMap((h) => h.lines.flatMap((l) => (l.kind === "add" && l.newNumber !== null ? [l.newNumber] : []))) ?? []));
  const loaded = createMemo(() => !!source());
  let body: HTMLDivElement | undefined;
  // The lines asked for come into view, a little below the top; without any the file starts at its top.
  createEffect(() => {
    const r = range();
    // When the file comes, not when it is read again: the reader's place in it is theirs.
    if (!loaded() || !body || props.folded) return;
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
        <Show when={source() !== undefined} fallback={<p class="muted file-pane-note">Loading…</p>}>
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
