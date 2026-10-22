import { For, Show, createMemo, createSignal } from "solid-js";
import { A } from "@solidjs/router";
import type { DiffFile, DiffLine, Hunk, LineAnchor, Thread } from "../../core/types.ts";
import { lineKey, useComments } from "../comments.tsx";
import { CommentComposer, CommentThread } from "./CommentThread.tsx";

export type DiffMode = "unified" | "split";

/** Element id of a file on the Code page, used for `#` links from embedded snippets. */
export function fileAnchor(path: string): string {
  return "file-" + path.replace(/[^a-zA-Z0-9]+/g, "-");
}

/**
 * One file of the diff. Used on the Code page (full file, collapsible,
 * generated files collapsed by default) and inside aspect details
 * (`embedded`: only the referenced hunks, always open, links to the Code page).
 */
export function Diff(props: { file: DiffFile; mode?: DiffMode; embedded?: boolean }) {
  const mode = () => props.mode ?? "unified";
  const [open, setOpen] = createSignal(props.embedded || !props.file.noise);

  return (
    <section class="diff" classList={{ embedded: props.embedded }} id={props.embedded ? undefined : fileAnchor(props.file.path)}>
      <header class="diff-header" onClick={() => !props.embedded && setOpen(!open())}>
        <span class="diff-toggle">{props.embedded ? "" : open() ? "▾" : "▸"}</span>
        <span class="diff-path">
          <Show when={props.file.status === "renamed"}>
            <span class="muted">{props.file.oldPath} → </span>
          </Show>
          {props.file.path}
        </span>
        <Show when={props.file.status !== "modified"}>
          <span class={`badge badge-${props.file.status}`}>{props.file.status}</span>
        </Show>
        <Show when={props.file.noise}>
          <span class="badge">generated</span>
        </Show>
        <span class="stat">
          <span class="add">+{props.file.additions}</span> <span class="del">−{props.file.deletions}</span>
        </span>
        <Show when={props.embedded}>
          <A class="diff-open" href={`/code#${fileAnchor(props.file.path)}`}>
            Open in Code
          </A>
        </Show>
      </header>
      <Show when={open()}>
        <Show when={!props.file.binary} fallback={<div class="diff-note">Binary file not shown.</div>}>
          <Show when={mode() === "unified"} fallback={<SplitTable file={props.file} />}>
            <UnifiedTable file={props.file} />
          </Show>
        </Show>
      </Show>
    </section>
  );
}

/** Comment state shared by both table layouts: existing threads per line and the line being commented on. */
function useLineComments(file: () => DiffFile) {
  const comments = useComments();
  const threads = createMemo(() => comments.lineThreads(file().path));
  const [composing, setComposing] = createSignal<string | null>(null);
  const anchorOf = (line: DiffLine): LineAnchor =>
    line.kind === "del"
      ? { kind: "line", file: file().path, side: "old", line: line.oldNumber! }
      : { kind: "line", file: file().path, side: "new", line: line.newNumber! };
  return {
    anchorOf,
    threadsOf: (line: DiffLine): Thread[] => threads().get(lineKey(anchorOf(line))) ?? [],
    isComposing: (line: DiffLine) => composing() === lineKey(anchorOf(line)),
    compose: (line: DiffLine) => setComposing(lineKey(anchorOf(line))),
    cancel: () => setComposing(null),
    start: async (line: DiffLine, text: string) => {
      await comments.start(anchorOf(line), text);
      setComposing(null);
    },
  };
}

type LineComments = ReturnType<typeof useLineComments>;

function UnifiedTable(props: { file: DiffFile }) {
  const lc = useLineComments(() => props.file);
  return (
    <table class="diff-table unified">
      <colgroup>
        <col class="col-num" />
        <col class="col-num" />
        <col class="col-marker" />
        <col />
      </colgroup>
      <tbody>
        <For each={props.file.hunks}>
          {(hunk) => (
            <>
              <HunkRow hunk={hunk} cols={4} />
              <For each={hunk.lines}>
                {(line) => (
                  <>
                    <tr class={`line ${line.kind}`}>
                      <td class="num">{line.oldNumber}</td>
                      <td class="num">{line.newNumber}</td>
                      <td class="marker">
                        {marker(line)}
                        <AddCommentButton onClick={() => lc.compose(line)} />
                      </td>
                      <td class="code" innerHTML={line.html} />
                    </tr>
                    <LineThreads line={line} lc={lc} cols={4} />
                  </>
                )}
              </For>
            </>
          )}
        </For>
      </tbody>
    </table>
  );
}

function SplitTable(props: { file: DiffFile }) {
  const lc = useLineComments(() => props.file);
  return (
    <table class="diff-table split">
      <colgroup>
        <col class="col-num" />
        <col />
        <col class="col-num" />
        <col />
      </colgroup>
      <tbody>
        <For each={props.file.hunks}>
          {(hunk) => (
            <>
              <HunkRow hunk={hunk} cols={4} />
              <For each={pairLines(hunk.lines)}>
                {([left, right]) => (
                  <>
                    <tr class="line">
                      <td class={`num ${left?.kind ?? "empty"}`}>
                        {left?.oldNumber}
                        <Show when={left}>{(l) => <AddCommentButton onClick={() => lc.compose(l())} />}</Show>
                      </td>
                      <td class={`code ${left?.kind ?? "empty"}`} innerHTML={left?.html ?? ""} />
                      <td class={`num ${right?.kind ?? "empty"}`}>
                        {right?.newNumber}
                        <Show when={right !== left && right}>{(r) => <AddCommentButton onClick={() => lc.compose(r())} />}</Show>
                      </td>
                      <td class={`code ${right?.kind ?? "empty"}`} innerHTML={right?.html ?? ""} />
                    </tr>
                    <Show when={left}>{(l) => <LineThreads line={l()} lc={lc} cols={4} />}</Show>
                    <Show when={right !== left && right}>{(r) => <LineThreads line={r()} lc={lc} cols={4} />}</Show>
                  </>
                )}
              </For>
            </>
          )}
        </For>
      </tbody>
    </table>
  );
}

function AddCommentButton(props: { onClick: () => void }) {
  return (
    <button class="add-comment" title="Comment on this line" onClick={props.onClick}>
      +
    </button>
  );
}

/** The row under a line holding its threads and/or the composer. */
function LineThreads(props: { line: DiffLine; lc: LineComments; cols: number }) {
  return (
    <Show when={props.lc.threadsOf(props.line).length > 0 || props.lc.isComposing(props.line)}>
      <tr class="comment-row">
        <td colSpan={props.cols}>
          <For each={props.lc.threadsOf(props.line)}>{(t) => <CommentThread thread={t} />}</For>
          <Show when={props.lc.isComposing(props.line)}>
            <CommentComposer autofocus onSubmit={(text) => props.lc.start(props.line, text)} onCancel={props.lc.cancel} />
          </Show>
        </td>
      </tr>
    </Show>
  );
}

function HunkRow(props: { hunk: Hunk; cols: number }) {
  const h = props.hunk;
  return (
    <tr class="hunk">
      <td colSpan={props.cols}>
        @@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@ {h.header}
      </td>
    </tr>
  );
}

function marker(line: DiffLine): string {
  return line.kind === "add" ? "+" : line.kind === "del" ? "−" : "";
}

/** Pairs deletions with the additions that follow them, GitHub-style. */
export function pairLines(lines: DiffLine[]): Array<[DiffLine | null, DiffLine | null]> {
  const rows: Array<[DiffLine | null, DiffLine | null]> = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "context") {
      rows.push([line, line]);
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push([dels[k] ?? null, adds[k] ?? null]);
  }
  return rows;
}
