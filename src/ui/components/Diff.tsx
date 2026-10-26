import { For, Show, createMemo, createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { A } from "@solidjs/router";
import { diffGaps } from "../../core/diff.ts";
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
 */
export function Diff(props: { file: DiffFile; mode?: DiffMode; embedded?: boolean }) {
  const mode = () => props.mode ?? "unified";
  const [open, setOpen] = createSignal(props.embedded || !props.file.noise);
  // Embedded snippets are trimmed hunks, so the lines around them are not all
  // unchanged; they link to the Code page instead of expanding.
  const expansion = useExpansion(() => props.file, () => !props.embedded);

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
          <Show when={mode() === "unified"} fallback={<SplitTable file={props.file} blocks={expansion.blocks()} expansion={expansion} />}>
            <UnifiedTable file={props.file} blocks={expansion.blocks()} expansion={expansion} />
          </Show>
        </Show>
      </Show>
    </section>
  );
}

/** Lines revealed per click, as on GitHub. */
const EXPAND_STEP = 20;

/** A hunk header row; `gap` is set when it can expand hidden lines. */
type HeaderBlock = { kind: "header"; hunk: Hunk | null; gap: number | null; up: boolean; down: boolean; all: boolean };
/** Lines in display order: a whole hunk, or unchanged lines revealed by expanding. */
type LinesBlock = { kind: "lines"; hunk: Hunk | null; lines: DiffLine[] };
type Block = HeaderBlock | LinesBlock;

/**
 * GitHub-style expanding of the unchanged lines between hunks. Each gap (see
 * `diffGaps`) is revealed from its top (`down`, below the previous hunk) and
 * from its bottom (`up`, above the next hunk). The file's new version is
 * fetched on the first click; files without one (`lineCount` absent) keep
 * plain hunk headers.
 */
function useExpansion(file: () => DiffFile, enabled: () => boolean) {
  const [source, setSource] = createSignal<Source["lines"] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [revealed, setRevealed] = createStore<Record<number, { up: number; down: number }>>({});
  const gaps = createMemo(() => {
    const f = file();
    return enabled() && f.lineCount !== undefined ? diffGaps(f.hunks, f.lineCount) : null;
  });

  const lines = new Map<number, DiffLine>();
  const lineAt = (n: number, offset: number): DiffLine => {
    let line = lines.get(n);
    if (!line) {
      const src = source()![n - 1];
      lines.set(n, (line = { kind: "context", oldNumber: n + offset, newNumber: n, text: src.text, html: src.html }));
    }
    return line;
  };
  const range = (from: number, to: number, offset: number) => Array.from({ length: to - from + 1 }, (_, k) => lineAt(from + k, offset));

  const blocks = createMemo((): Block[] => {
    const hunks = file().hunks;
    const g = gaps();
    if (!g) {
      return hunks.flatMap((hunk): Block[] => [
        { kind: "header", hunk, gap: null, up: false, down: false, all: false },
        { kind: "lines", hunk, lines: hunk.lines },
      ]);
    }
    const out: Block[] = [];
    g.forEach((gap, i) => {
      const hunk = hunks[i] ?? null;
      const size = Math.max(0, gap.end - gap.start + 1);
      const down = Math.min(revealed[i]?.down ?? 0, size);
      const up = Math.min(revealed[i]?.up ?? 0, size - down);
      const hidden = size - down - up;
      if (down > 0) out.push({ kind: "lines", hunk: null, lines: range(gap.start, gap.start + down - 1, gap.offset) });
      if (hidden > 0 || (hunk && size === 0)) {
        out.push({
          kind: "header",
          hunk,
          gap: hidden > 0 ? i : null,
          up: hunk !== null, // nothing above the trailing gap's end
          down: i > 0, // nothing below the start of the file
          all: hidden <= EXPAND_STEP,
        });
      }
      if (up > 0) out.push({ kind: "lines", hunk: null, lines: range(gap.end - up + 1, gap.end, gap.offset) });
      if (hunk) out.push({ kind: "lines", hunk, lines: hunk.lines });
    });
    return out;
  });

  const expand = async (gap: number, direction: "up" | "down" | "all") => {
    if (!source()) {
      try {
        const res = await fetch(`/api/source?path=${encodeURIComponent(file().path)}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? res.status);
        setSource((body as Source).lines);
        setError(null);
      } catch (err) {
        setError(`Cannot expand: ${err instanceof Error ? err.message : err}`);
        return;
      }
    }
    const current = revealed[gap] ?? { up: 0, down: 0 };
    if (direction === "all") setRevealed(gap, { up: current.up, down: Number.MAX_SAFE_INTEGER });
    else setRevealed(gap, { ...current, [direction]: current[direction] + EXPAND_STEP });
  };

  return { blocks, expand, error };
}

type Expansion = ReturnType<typeof useExpansion>;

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

function UnifiedTable(props: { file: DiffFile; blocks: Block[]; expansion: Expansion }) {
  const lc = useLineComments(() => props.file);
  const rows = createMemo(() =>
    props.blocks.flatMap((b): UnifiedRow[] => (b.kind === "header" ? [b] : b.lines.map(unifiedRow))),
  );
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
                <tr class={`line ${row.line.kind}`}>
                  <td class="num">{row.line.oldNumber}</td>
                  <td class="num">{row.line.newNumber}</td>
                  <td class="marker">
                    {marker(row.line)}
                    <AddCommentButton onClick={() => lc.compose(row.line)} />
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

function SplitTable(props: { file: DiffFile; blocks: Block[]; expansion: Expansion }) {
  const lc = useLineComments(() => props.file);
  const rows = createMemo(() =>
    props.blocks.flatMap((b): SplitRow[] => (b.kind === "header" ? [b] : b.hunk ? hunkPairs(b.hunk) : b.lines.map(contextPair))),
  );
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
                <tr class="line">
                  <td class={`num ${row.left?.kind ?? "empty"}`}>
                    {row.left?.oldNumber}
                    <Show when={row.left}>{(l) => <AddCommentButton onClick={() => lc.compose(l())} />}</Show>
                  </td>
                  <td class={`code ${row.left?.kind ?? "empty"}`} innerHTML={row.left?.html ?? ""} />
                  <td class={`num ${row.right?.kind ?? "empty"}`}>
                    {row.right?.newNumber}
                    <Show when={row.right !== row.left && row.right}>{(r) => <AddCommentButton onClick={() => lc.compose(r())} />}</Show>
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

// Row objects are cached per line (and per hunk for split pairs) so that <For>
// keeps the rows, and any open comment composer, when the blocks are rebuilt
// after an expand.

type UnifiedRow = HeaderBlock | { kind: "line"; line: DiffLine };
type SplitRow = HeaderBlock | { kind: "pair"; left: DiffLine | null; right: DiffLine | null };

const unifiedRows = new WeakMap<DiffLine, UnifiedRow>();
function unifiedRow(line: DiffLine): UnifiedRow {
  let row = unifiedRows.get(line);
  if (!row) unifiedRows.set(line, (row = { kind: "line", line }));
  return row;
}

const contextPairs = new WeakMap<DiffLine, SplitRow>();
function contextPair(line: DiffLine): SplitRow {
  let row = contextPairs.get(line);
  if (!row) contextPairs.set(line, (row = { kind: "pair", left: line, right: line }));
  return row;
}

const hunkPairCache = new WeakMap<Hunk, SplitRow[]>();
function hunkPairs(hunk: Hunk): SplitRow[] {
  let rows = hunkPairCache.get(hunk);
  if (!rows) hunkPairCache.set(hunk, (rows = pairLines(hunk.lines).map(([left, right]) => ({ kind: "pair", left, right }))));
  return rows;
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

/**
 * A hunk header, with expand buttons when there are hidden unchanged lines
 * above it (or, for the row after the last hunk, below the previous one).
 */
function HunkRow(props: { header: HeaderBlock; expansion: Expansion; numCols: number; cols: number }) {
  const h = () => props.header.hunk;
  const gap = () => props.header.gap;
  return (
    <tr class="hunk">
      <td class="hunk-expand" colSpan={props.numCols}>
        <Show when={gap() !== null}>
          <Show
            when={!props.header.all}
            fallback={<ExpandButton title="Expand all" label="↕" onClick={() => props.expansion.expand(gap()!, "all")} />}
          >
            <Show when={props.header.down}>
              <ExpandButton title="Expand down" label="↓" onClick={() => props.expansion.expand(gap()!, "down")} />
            </Show>
            <Show when={props.header.up}>
              <ExpandButton title="Expand up" label="↑" onClick={() => props.expansion.expand(gap()!, "up")} />
            </Show>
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
