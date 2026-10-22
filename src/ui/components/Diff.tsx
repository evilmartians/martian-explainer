import { For, Show, createSignal } from "solid-js";
import { A } from "@solidjs/router";
import type { DiffFile, DiffLine, Hunk } from "../../core/types.ts";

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

function UnifiedTable(props: { file: DiffFile }) {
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
                  <tr class={`line ${line.kind}`}>
                    <td class="num">{line.oldNumber}</td>
                    <td class="num">{line.newNumber}</td>
                    <td class="marker">{marker(line)}</td>
                    <td class="code" innerHTML={line.html} />
                  </tr>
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
                  <tr class="line">
                    <td class={`num ${left?.kind ?? "empty"}`}>{left?.oldNumber}</td>
                    <td class={`code ${left?.kind ?? "empty"}`} innerHTML={left?.html ?? ""} />
                    <td class={`num ${right?.kind ?? "empty"}`}>{right?.newNumber}</td>
                    <td class={`code ${right?.kind ?? "empty"}`} innerHTML={right?.html ?? ""} />
                  </tr>
                )}
              </For>
            </>
          )}
        </For>
      </tbody>
    </table>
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
