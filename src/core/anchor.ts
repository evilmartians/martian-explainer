// Comment anchors: what a thread is attached to. Shared by the server, the CLI
// and the UI, so nothing here may touch Node APIs.

import { SLICES_DIR, isSliceId } from "./slice.ts";
import type { Anchor, DiffFile, DiffLine, FilePlaces, LineAnchor } from "./types.ts";

/** The first line of a line anchor: its `startSide`/`startLine`, or the line itself. */
export function rangeStart(a: LineAnchor): { side: LineAnchor["side"]; line: number } {
  return a.startLine !== undefined ? { side: a.startSide ?? a.side, line: a.startLine } : { side: a.side, line: a.line };
}

/** A line anchor covers more than one line. */
export function isRange(a: LineAnchor): boolean {
  const s = rangeStart(a);
  return s.side !== a.side || s.line !== a.line;
}

/** A line anchor has a deleted line at one of its ends: its numbers are those of one patch only. */
export function hasDeletedLine(a: LineAnchor): boolean {
  return a.side === "old" || rangeStart(a).side === "old";
}

/**
 * A line anchor is a place in this view of an incremental round's code: `whole` is the whole change
 * (`full.patch`), otherwise the round's own diff. Lines of the `new` side are the same lines in both;
 * deleted lines belong to the patch they were commented on in, and so does a range marked as one of the
 * whole change (it has deleted lines of it between its ends).
 */
export function inView(a: LineAnchor, whole: boolean): boolean {
  return a.patch === "full" ? whole : !whole || !hasDeletedLine(a);
}

/** Where a line of a diff is anchored: deleted lines on the `old` side, everything else on `new`. */
export function lineOf(line: Pick<DiffLine, "kind" | "oldNumber" | "newNumber">): Pick<LineAnchor, "side" | "line"> {
  return line.kind === "del" ? { side: "old", line: line.oldNumber! } : { side: "new", line: line.newNumber! };
}

/** The lines the hunks of a file's diff have (see `FilePlaces`). */
export function placesOf(file: DiffFile): FilePlaces {
  return {
    path: file.path,
    added: file.hunks.map((h) => [h.newStart, h.newStart + h.newLines - 1]),
    deleted: file.hunks.flatMap((h) => h.lines.filter((l) => l.kind === "del").map((l) => lineOf(l).line)),
  };
}

/**
 * The views of a round's code that have the place of an anchor on a file or on lines: `own` is the round's
 * diff, `whole` the whole change of an incremental round (`full`: `Review.fullFiles`). This is where a
 * thread is counted, and where the reader is taken to see it. A view has a file's anchor when it has the
 * file. It has an anchor on lines when it is one of this view (`inView`) and the last of its lines (the one
 * its thread is under) is among the lines of the hunks. A line no hunk of either view has (context that was
 * unfolded to comment on it) is of every view that has its file and may show the anchor.
 */
export function anchorViews(a: Anchor, own: FilePlaces[], full: FilePlaces[] | undefined): { own: boolean; whole: boolean } {
  if (a.kind !== "line" && a.kind !== "file") return { own: false, whole: false };
  const files = { own: own.find((f) => f.path === a.file), whole: full?.find((f) => f.path === a.file) };
  if (a.kind === "file") return { own: !!files.own, whole: !!files.whole };
  const inHunks = (f: FilePlaces | undefined) => !!f && (a.side === "old" ? f.deleted.includes(a.line) : f.added.some(([from, to]) => from <= a.line && a.line <= to));
  const shows = { own: inView(a, false), whole: inView(a, true) };
  const has = { own: shows.own && inHunks(files.own), whole: shows.whole && inHunks(files.whole) };
  return has.own || has.whole ? has : { own: shows.own && !!files.own, whole: shows.whole && !!files.whole };
}

/** `Line 12`, `Lines 12–15`, `Deleted lines 3–4`, `Deleted line 3 to line 5`. */
export function lineLabel(a: LineAnchor): string {
  const s = rangeStart(a);
  if (!isRange(a)) return a.side === "old" ? `Deleted line ${a.line}` : `Line ${a.line}`;
  if (s.side === a.side) return `${a.side === "old" ? "Deleted lines" : "Lines"} ${s.line}–${a.line}`;
  const end = (side: LineAnchor["side"], n: number) => (side === "old" ? `deleted line ${n}` : `line ${n}`);
  return `${s.side === "old" ? "Deleted line" : "Line"} ${s.line} to ${end(a.side, a.line)}`;
}

/** How the agent and the UI refer to an anchor: `src/a.ts:12-15`, `src/a.ts (whole file)`. */
export function describeAnchor(anchor: Anchor): string {
  if (anchor.kind === "file") return `${anchor.file} (whole file)`;
  // A slice's page is a file too, next to the aspects.
  if (anchor.kind === "text") return isSliceId(anchor.aspect) ? `text of the page ${SLICES_DIR}/${anchor.aspect}.md` : `text of aspect ${anchor.aspect}`;
  if (anchor.kind === "decision") return `decision "${anchor.question}"`;
  if (anchor.kind === "grill") return `question "${anchor.title}"`;
  const s = rangeStart(anchor);
  // Deleted lines of the whole change, at the ends of a range or between them, are not those of the round's own diff.
  const of = anchor.patch === "full" ? " of the whole change" : "";
  if (!isRange(anchor)) return `${anchor.file}:${anchor.line}${anchor.side === "old" ? ` (deleted line${of})` : ""}`;
  if (s.side === anchor.side) return `${anchor.file}:${s.line}-${anchor.line}${anchor.side === "old" ? ` (deleted lines${of})` : of && ` (${of.trim()})`}`;
  return `${anchor.file}, ${lineLabel(anchor).toLowerCase()}${of && ` (${of.trim()})`}`;
}

export function sameAnchor(a: Anchor, b: Anchor): boolean {
  if (a.kind === "line" && b.kind === "line") {
    const sa = rangeStart(a);
    const sb = rangeStart(b);
    return a.file === b.file && a.side === b.side && a.line === b.line && sa.side === sb.side && sa.line === sb.line && a.patch === b.patch;
  }
  if (a.kind === "file" && b.kind === "file") return a.file === b.file;
  if (a.kind === "text" && b.kind === "text") return a.aspect === b.aspect && a.quote === b.quote && a.before === b.before;
  if (a.kind === "decision" && b.kind === "decision") return a.decision === b.decision && a.quote === b.quote && a.before === b.before;
  return false;
}

/** A quote, or a text it is looked up in, as the two are compared: whitespace runs as one space, none at the ends. */
export function squash(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Where `quote` starts in `text` (its whitespace runs already one space each), every time it is there. */
export function quoteStarts(text: string, quote: string): number[] {
  const needle = squash(quote);
  const found: number[] = [];
  if (!needle) return found;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) found.push(at);
  return found;
}

/**
 * Where the quote of an anchor starts in `text`, or -1: the first place it comes right after `before`. An
 * anchor without `before` is one at the very start of its text, or one saved when anchors had none: the
 * first place the quote is at.
 */
export function findQuote(text: string, quote: string, before?: string): number {
  return quoteStarts(text, quote).find((at) => !before || text.slice(0, at).endsWith(before)) ?? -1;
}

/** How much of the text before a quote an anchor holds, unless the same text comes before the same words earlier. */
const BEFORE_LENGTH = 32;

/**
 * The `before` of an anchor on the `quote` that starts at `at` in `text`: the text right before it, as much
 * of it as none of the same words earlier in the text follows, so that `findQuote` comes back to `at`.
 * Empty at the very start of the text.
 */
export function quoteBefore(text: string, quote: string, at: number): string {
  const earlier = quoteStarts(text, quote).filter((start) => start < at);
  for (let length = BEFORE_LENGTH; ; length *= 2) {
    const before = text.slice(Math.max(0, at - length), at);
    if (length >= at || earlier.every((start) => !text.slice(0, start).endsWith(before))) return before;
  }
}

/** The passage an anchor quotes, if it is on one. */
export function anchorQuote(a: Anchor): string | undefined {
  return a.kind === "text" || a.kind === "decision" ? a.quote : undefined;
}

/** The file an anchor is in, if it is in one. */
export function anchorFile(a: Anchor): string | undefined {
  return a.kind === "line" || a.kind === "file" ? a.file : undefined;
}

/**
 * Checks an anchor sent by the UI and keeps only its known fields; throws
 * with a message for the response otherwise. A one-line range is stored as a
 * plain line, and `patch` only where it tells something (see `LineAnchor`): not on one line of the new side.
 */
export function parseAnchor(value: unknown): Anchor {
  const v = (value ?? {}) as Record<string, unknown>;
  const str = (k: string) => {
    if (typeof v[k] !== "string" || !v[k]) throw new Error(`anchor.${k} must be a non-empty string`);
    return v[k] as string;
  };
  const side = (k: string) => {
    if (v[k] !== "old" && v[k] !== "new") throw new Error(`anchor.${k} must be "old" or "new"`);
    return v[k] as LineAnchor["side"];
  };
  const num = (k: string) => {
    if (!Number.isInteger(v[k]) || (v[k] as number) < 1) throw new Error(`anchor.${k} must be a positive integer`);
    return v[k] as number;
  };
  const before = () => (v.before === undefined ? {} : { before: str("before") });
  switch (v.kind) {
    case "text":
      return { kind: "text", aspect: str("aspect"), quote: str("quote"), ...before() };
    case "decision":
      return { kind: "decision", decision: str("decision"), question: str("question"), ...(v.quote === undefined ? {} : { quote: str("quote"), ...before() }) };
    case "file":
      return { kind: "file", file: str("file") };
    case "line": {
      if (v.patch !== undefined && v.patch !== "full") throw new Error(`anchor.patch must be "full" when it is set`);
      const plain: LineAnchor = { kind: "line", file: str("file"), side: side("side"), line: num("line") };
      const ranged: LineAnchor = v.startLine === undefined ? plain : { ...plain, startSide: v.startSide === undefined ? plain.side : side("startSide"), startLine: num("startLine") };
      const anchor = isRange(ranged) ? ranged : plain;
      // One line of the new side is the same line in both patches; a range may have deleted lines between its ends.
      return v.patch === "full" && (hasDeletedLine(anchor) || isRange(anchor)) ? { ...anchor, patch: "full" } : anchor;
    }
    default:
      throw new Error(`anchor.kind must be "line", "file", "text" or "decision"`);
  }
}
