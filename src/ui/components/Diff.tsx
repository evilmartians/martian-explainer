import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { createStore } from "solid-js/store";
import { A } from "@solidjs/router";
import { EXPAND_STEP, layoutSlots, sections, windowsOf, type Extensions, type Slot } from "../../core/expand.ts";
import { useReview } from "../review.tsx";
import type { DiffFile, DiffLine, Hunk, LineAnchor, Source, Thread } from "../../core/types.ts";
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
 * Both expand GitHub-style; a snippet expands within the full file's diff.
 * `wholeChange`: a file of an incremental round's whole change, which takes
 * no comments (they are anchored to the round's own diff).
 * `open`/`onToggle` let the Code page control collapsing; `actions` go to the
 * right end of the header.
 */
export function Diff(props: {
  file: DiffFile;
  mode?: DiffMode;
  embedded?: boolean;
  wholeChange?: boolean;
  open?: boolean;
  onToggle?: () => void;
  actions?: JSX.Element;
}) {
  const mode = () => props.mode ?? "unified";
  const [ownOpen, setOwnOpen] = createSignal(props.embedded || !props.file.noise);
  const open = () => props.open ?? ownOpen();
  const toggle = () => (props.onToggle ? props.onToggle() : setOwnOpen(!ownOpen()));
  const review = useReview();
  // A snippet holds trimmed hunks; it expands within the full file of the review.
  const full = () => (props.embedded && review()?.diff.find((f) => f.path === props.file.path)) || props.file;
  const sourceUrl = () => {
    const q = new URLSearchParams({ path: full().path });
    const round = review()?.round.id;
    if (round) q.set("round", round);
    if (props.wholeChange) q.set("full", "1");
    return `/api/source?${q}`;
  };
  const expansion = useExpansion(full, () => props.file.hunks, sourceUrl);

  return (
    <section
      class="diff"
      classList={{ embedded: props.embedded, collapsed: !open() }}
      id={props.embedded ? undefined : fileAnchor(props.file.path)}
      data-path={props.file.path}
    >
      <header class="diff-header" onClick={() => !props.embedded && toggle()}>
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
          <A class="diff-open" href={review.link(`/code#${fileAnchor(props.file.path)}`)}>
            Open in Code
          </A>
        </Show>
        <Show when={props.actions}>
          <span class="diff-actions" onClick={(e) => e.stopPropagation()}>
            {props.actions}
          </span>
        </Show>
      </header>
      <Show when={open()}>
        <Show when={!props.file.binary} fallback={<div class="diff-note">Binary file not shown.</div>}>
          <Show when={mode() === "unified"} fallback={<SplitTable file={props.file} blocks={expansion.blocks()} expansion={expansion} noComments={props.wholeChange} />}>
            <UnifiedTable file={props.file} blocks={expansion.blocks()} expansion={expansion} noComments={props.wholeChange} />
          </Show>
        </Show>
      </Show>
    </section>
  );
}

/** A hunk header row, with what can be expanded above it (`target` is the section index). */
type HeaderBlock = { kind: "header"; hunk: Hunk | null; target: number; up: boolean; down: boolean; all: boolean };
type LinesBlock = { kind: "lines"; lines: DiffLine[] };
type Block = HeaderBlock | LinesBlock;

/**
 * The rows of a diff as expandable sections (see `core/expand.ts`). `file` is
 * the full file from the review; `shown` the hunks to start from - the file's
 * own, or a snippet's trimmed ones. The file's new version is fetched on the
 * first expand that needs it.
 */
function useExpansion(file: () => DiffFile, shown: () => Hunk[], sourceUrl: () => string) {
  const [source, setSource] = createSignal<Source["lines"] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [ext, setExt] = createStore<Extensions>({});
  const layout = createMemo(() => layoutSlots(file()));
  const base = createMemo(() => windowsOf(layout(), shown()));
  const current = createMemo(() => sections(layout(), base(), ext));

  const unchanged = new Map<number, DiffLine>();
  const lineOf = (slot: Slot): DiffLine => {
    if (slot.line) return slot.line;
    let line = unchanged.get(slot.n);
    if (!line) {
      const src = source()![slot.n - 1];
      const n = slot.n;
      unchanged.set(n, (line = { kind: "context", oldNumber: n + slot.offset, newNumber: n, text: src.text, html: src.html }));
    }
    return line;
  };

  const blocks = createMemo((): Block[] => {
    const { slots } = layout();
    const { sections: list, trailing } = current();
    const out: Block[] = [];
    list.forEach((sec, k) => {
      const lines = slots.slice(sec.start, sec.end + 1).map(lineOf);
      const hunk = slots.slice(sec.start, sec.end + 1).find((s) => s.hunk)?.hunk ?? null;
      out.push({ kind: "header", hunk: headerHunk(lines, hunk), target: k, up: sec.up > 0, down: sec.down > 0, all: sec.all });
      out.push({ kind: "lines", lines });
    });
    if (trailing > 0) out.push({ kind: "header", hunk: null, target: list.length, up: false, down: true, all: trailing <= EXPAND_STEP });
    return out;
  });

  const expand = async (target: number, direction: "up" | "down" | "all") => {
    if (file().lineCount !== undefined && !source()) {
      try {
        const res = await fetch(sourceUrl());
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? res.status);
        setSource((body as Source).lines);
        setError(null);
      } catch (err) {
        setError(`Cannot expand: ${err instanceof Error ? err.message : err}`);
        return;
      }
    }
    const { sections: list, trailing, trailingOwner } = current();
    const grow = (owner: number, side: "up" | "down", by: number) => {
      const e = ext[owner] ?? { up: 0, down: 0 };
      setExt(owner, { ...e, [side]: e[side] + by });
    };
    const sec = list[target];
    if (!sec) grow(trailingOwner, "down", direction === "all" ? trailing : EXPAND_STEP);
    else if (direction === "down") grow(list[target - 1].downOwner, "down", EXPAND_STEP);
    else grow(sec.upOwner, "up", direction === "all" ? sec.up : EXPAND_STEP);
  };

  return { blocks, expand, error };
}

/** `@@ -a,b +c,d @@ context` for the lines of a section; the context comes from the hunk it overlaps. */
function headerHunk(lines: DiffLine[], hunk: Hunk | null): Hunk {
  return {
    header: hunk?.header ?? "",
    oldStart: lines.find((l) => l.oldNumber !== null)?.oldNumber ?? 0,
    oldLines: lines.filter((l) => l.kind !== "add").length,
    newStart: lines.find((l) => l.newNumber !== null)?.newNumber ?? 0,
    newLines: lines.filter((l) => l.kind !== "del").length,
    lines: [],
  };
}

type Expansion = ReturnType<typeof useExpansion>;

/**
 * Comment state shared by both table layouts: existing threads per line and
 * the line being commented on. `disabled`: no threads and no new comments.
 */
function useLineComments(file: () => DiffFile, disabled: () => boolean) {
  const comments = useComments();
  const threads = createMemo(() => (disabled() ? new Map<string, Thread[]>() : comments.lineThreads(file().path)));
  const [composing, setComposing] = createSignal<string | null>(null);
  const anchorOf = (line: DiffLine): LineAnchor =>
    line.kind === "del"
      ? { kind: "line", file: file().path, side: "old", line: line.oldNumber! }
      : { kind: "line", file: file().path, side: "new", line: line.newNumber! };
  return {
    anchorOf,
    canComment: () => !disabled() && !comments.readOnly(),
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

function UnifiedTable(props: { file: DiffFile; blocks: Block[]; expansion: Expansion; noComments?: boolean }) {
  const lc = useLineComments(() => props.file, () => !!props.noComments);
  const rows = createMemo(() =>
    props.blocks.flatMap((b): UnifiedRow[] => (b.kind === "header" ? [b] : b.lines.map(unifiedRow))),
  );
  const starts = createMemo(() => changeStarts(rows(), (row) => row.kind === "line" && row.line.kind !== "context"));
  return (
    <table class="diff-table unified">
      <colgroup>
        <col class="col-num" />
        <col class="col-num" />
        <col class="col-marker" />
        <col />
      </colgroup>
      <tbody>
        <For each={rows()}>
          {(row) =>
            row.kind === "header" ? (
              <HunkRow header={row} expansion={props.expansion} numCols={2} cols={4} />
            ) : (
              <>
                <tr class={`line ${row.line.kind}`} classList={{ chg: row.line.kind !== "context", "chg-start": starts().has(row) }}>
                  <td class="num">{row.line.oldNumber}</td>
                  <td class="num">{row.line.newNumber}</td>
                  <td class="marker">
                    {marker(row.line)}
                    <AddCommentButton lc={lc} onClick={() => lc.compose(row.line)} />
                  </td>
                  <td class="code" innerHTML={row.line.html} />
                </tr>
                <LineThreads line={row.line} lc={lc} cols={4} />
              </>
            )
          }
        </For>
      </tbody>
    </table>
  );
}

function SplitTable(props: { file: DiffFile; blocks: Block[]; expansion: Expansion; noComments?: boolean }) {
  const lc = useLineComments(() => props.file, () => !!props.noComments);
  const rows = createMemo(() =>
    props.blocks.flatMap((b): SplitRow[] => (b.kind === "header" ? [b] : pairLines(b.lines).map(([left, right]) => pairRow(left, right)))),
  );
  const changed = (row: SplitRow) => row.kind === "pair" && (row.left?.kind ?? "add") !== "context";
  const starts = createMemo(() => changeStarts(rows(), changed));
  return (
    <table class="diff-table split">
      <colgroup>
        <col class="col-num" />
        <col />
        <col class="col-num" />
        <col />
      </colgroup>
      <tbody>
        <For each={rows()}>
          {(row) =>
            row.kind === "header" ? (
              <HunkRow header={row} expansion={props.expansion} numCols={1} cols={4} />
            ) : (
              <>
                <tr class="line" classList={{ chg: changed(row), "chg-start": starts().has(row) }}>
                  <td class={`num ${row.left?.kind ?? "empty"}`}>
                    {row.left?.oldNumber}
                    <Show when={row.left}>{(l) => <AddCommentButton lc={lc} onClick={() => lc.compose(l())} />}</Show>
                  </td>
                  <td class={`code ${row.left?.kind ?? "empty"}`} innerHTML={row.left?.html ?? ""} />
                  <td class={`num ${row.right?.kind ?? "empty"}`}>
                    {row.right?.newNumber}
                    <Show when={row.right !== row.left && row.right}>{(r) => <AddCommentButton lc={lc} onClick={() => lc.compose(r())} />}</Show>
                  </td>
                  <td class={`code ${row.right?.kind ?? "empty"}`} innerHTML={row.right?.html ?? ""} />
                </tr>
                <Show when={row.left}>{(l) => <LineThreads line={l()} lc={lc} cols={4} />}</Show>
                <Show when={row.right !== row.left && row.right}>{(r) => <LineThreads line={r()} lc={lc} cols={4} />}</Show>
              </>
            )
          }
        </For>
      </tbody>
    </table>
  );
}

/**
 * The first rows of the runs of changed rows: the targets of the Code page's
 * next/previous change keys, found in the DOM by their `chg-start` class.
 */
function changeStarts<T>(rows: T[], isChange: (row: T) => boolean): Set<T> {
  const starts = new Set<T>();
  rows.forEach((row, i) => isChange(row) && !(i > 0 && isChange(rows[i - 1])) && starts.add(row));
  return starts;
}

// Row objects are cached per line so that <For> keeps the rows, and any open
// comment composer, when the blocks are rebuilt after an expand.

type UnifiedRow = HeaderBlock | { kind: "line"; line: DiffLine };
type SplitRow = HeaderBlock | { kind: "pair"; left: DiffLine | null; right: DiffLine | null };

const unifiedRows = new WeakMap<DiffLine, UnifiedRow>();
function unifiedRow(line: DiffLine): UnifiedRow {
  let row = unifiedRows.get(line);
  if (!row) unifiedRows.set(line, (row = { kind: "line", line }));
  return row;
}

const splitRows = new WeakMap<DiffLine, SplitRow & { kind: "pair" }>();
function pairRow(left: DiffLine | null, right: DiffLine | null): SplitRow {
  const key = (left ?? right)!;
  let row = splitRows.get(key);
  if (!row || row.left !== left || row.right !== right) splitRows.set(key, (row = { kind: "pair", left, right }));
  return row;
}

function AddCommentButton(props: { lc: LineComments; onClick: () => void }) {
  return (
    <Show when={props.lc.canComment()}>
      <button class="add-comment" title="Comment on this line" onClick={props.onClick}>
        +
      </button>
    </Show>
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

/** A section header: `@@` line numbers and expand buttons for the hidden lines above it (below, for the trailing row). */
function HunkRow(props: { header: HeaderBlock; expansion: Expansion; numCols: number; cols: number }) {
  const h = () => props.header.hunk;
  const expand = (direction: "up" | "down" | "all") => props.expansion.expand(props.header.target, direction);
  return (
    <tr class="hunk">
      <td class="hunk-expand" colSpan={props.numCols}>
        <Show when={!props.header.all} fallback={<ExpandButton title="Expand all" label="↕" onClick={() => expand("all")} />}>
          <Show when={props.header.down}>
            <ExpandButton title="Expand down" label="↓" onClick={() => expand("down")} />
          </Show>
          <Show when={props.header.up}>
            <ExpandButton title="Expand up" label="↑" onClick={() => expand("up")} />
          </Show>
        </Show>
      </td>
      <td colSpan={props.cols - props.numCols}>
        <Show when={h()}>
          {(hunk) => (
            <>
              @@ -{hunk().oldStart},{hunk().oldLines} +{hunk().newStart},{hunk().newLines} @@ {hunk().header}
            </>
          )}
        </Show>
        <Show when={props.expansion.error()}>
          <span class="error"> {props.expansion.error()}</span>
        </Show>
      </td>
    </tr>
  );
}

function ExpandButton(props: { title: string; label: string; onClick: () => void }) {
  return (
    <button class="expand" title={props.title} onClick={props.onClick}>
      {props.label}
    </button>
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
