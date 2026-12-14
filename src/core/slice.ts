import { parseDiffRef, sliceHunk } from "./diff.ts";
import type { DiffFile, DiffLine, DiffRef, Hunk } from "./types.ts";

/**
 * Slices: a change is reviewed in full or by parts of it. A slice is a page of
 * text about one part plus that part of the diff. The agent that runs the
 * review names the slices of a change that has separate parts (`mex slices`,
 * see `Proposal`), and the reviewer adds one by asking a question with "+";
 * either way a headless session of the agent writes it (server/explainer.ts;
 * slicePages.ts renders them). A written slice is a file of the round,
 * `slices/<id>.md`:
 *
 *   # A title of a few words
 *
 *   > The question as it was asked
 *
 *   @slice src/api/orders.ts:12-40
 *   @slice src/ui/OrderRow.tsx
 *
 *   the text: markdown with `@diff path[:from-to]` (the change), `@code
 *   path[:from-to]` (the code as it is now), mermaid diagrams, `media/` images
 *
 * The `@slice` lines are the slice's diff: the parts of `diff.patch` they name,
 * in the syntax of `@diff`. A slice may have none (a question about the code
 * around the change), and is then its text alone.
 *
 * Like an aspect, the file can be edited by hand and the browser updates.
 * Nothing here touches Node APIs: the UI cuts the slices' diffs itself.
 */
export const SLICES_DIR = "slices";

/** `slices.json` of a round: the slices the agent named for it (see `Proposal`). */
export const PROPOSAL_FILE = "slices.json";

/** The id of the slice that holds what the named slices left out; it has no file. */
export const OTHER_ID = "other";

/** Ids start with `s`, an aspect's with its number: a comment's `aspect` tells which of the two it is on. */
export const isSliceId = (id: string) => /^s\d+(-|$)/.test(id);

export function sliceId(n: number, question: string): string {
  const words = question.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = "";
  for (const w of words) {
    if (slug && slug.length + 1 + w.length > 40) break;
    // a first word longer than that is cut: the id is a file name
    slug += (slug ? "-" : "") + w.slice(0, 40);
  }
  return `s${String(n).padStart(2, "0")}${slug ? `-${slug}` : ""}`;
}

/** The number in `s07-…`; 0 for anything else. */
export const sliceNumber = (id: string) => Number(id.match(/^s(\d+)/)?.[1] ?? 0);

/** A slice the agent named: the server writes it, as it writes one the reviewer asks for. */
export interface ProposedSlice {
  id: string;
  title: string;
  /** What the slice is to explain, in a line: the question its writer gets. */
  question: string;
}

/** `slices.json` */
export interface Proposal {
  slices: ProposedSlice[];
}

/**
 * What `mex slices` reads: a `# title` line for each slice and under it what the slice
 * is to explain. Throws with what is wrong when it is not at least two such slices.
 */
export function parseProposal(source: string, firstNumber = 1): Proposal {
  const slices: ProposedSlice[] = [];
  let current: { title: string; lines: string[] } | null = null;
  const close = () => {
    if (!current) return;
    const question = oneLine(current.lines.join(" "));
    if (!question) throw new Error(`The slice "${current.title}" has no line under its title saying what it is to explain.`);
    slices.push({ id: sliceId(firstNumber + slices.length, current.title), title: current.title, question });
  };
  for (const line of source.split("\n")) {
    const heading = line.match(/^#\s+(.+?)\s*$/);
    if (heading) {
      close();
      current = { title: heading[1], lines: [] };
    } else if (current) current.lines.push(line);
    else if (line.trim()) throw new Error('The first line must be the "# <title>" of a slice.');
  }
  close();
  if (slices.length < 2) throw new Error("Name at least two slices: a change that does not split into parts has none.");
  return { slices };
}

export interface SliceFile {
  /** Empty when the file has no `#` heading. */
  title: string;
  /** Empty when no quote follows the heading. */
  question: string;
  /** The slice's diff, as its `@slice` lines name it. */
  refs: DiffRef[];
  body: string;
}

const formatRef = (ref: DiffRef) => `${ref.path}${ref.from !== undefined ? `:${ref.from}${ref.to !== undefined && ref.to !== ref.from ? `-${ref.to}` : ""}` : ""}`;

export function formatSliceFile(file: SliceFile): string {
  const quote = file.question
    .trim()
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
  const refs = file.refs.map((r) => `@slice ${formatRef(r)}\n`).join("");
  return `# ${file.title.trim() || oneLine(file.question)}\n\n${quote}\n\n${refs ? `${refs}\n` : ""}${file.body.trim()}\n`;
}

export function parseSliceFile(source: string): SliceFile {
  const lines = source.split("\n");
  let i = lines.findIndex((l) => l.trim() !== "");
  let title = "";
  if (i >= 0 && /^#\s+/.test(lines[i])) title = lines[i++].replace(/^#\s+/, "").trim();
  else i = Math.max(i, 0);
  while (i < lines.length && lines[i].trim() === "") i++;
  const quote: string[] = [];
  while (i < lines.length && /^>/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ""));
  const { refs, body } = splitRefs(lines.slice(i));
  return { title, question: quote.join("\n").trim(), refs, body };
}

/** Takes the `@slice path[:from-to]` lines out of a text: wherever they are outside code, they are not part of the page. */
function splitRefs(lines: string[]): { refs: DiffRef[]; body: string } {
  const refs: DiffRef[] = [];
  const rest: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && line.match(/^@slice\s+(.+?)\s*$/);
    const ref = m && parseDiffRef(m[1]);
    if (ref) refs.push(ref);
    else rest.push(line);
  }
  return { refs, body: rest.join("\n").trim() };
}

/**
 * What the agent's reply is as a slice: its first `# ` line is the title, the
 * `@slice` lines its diff, the rest the body. `partial` is a reply still being
 * written: an unfinished last line is left out, and so is a code block that is
 * not closed yet (half a diagram is not a diagram), so what is shown only ever grows.
 */
export function replyParts(reply: string, partial = false): { title: string; refs: DiffRef[]; body: string } {
  let text = reply;
  if (partial) {
    text = text.slice(0, text.lastIndexOf("\n") + 1);
    const lines = text.split("\n");
    let open = -1;
    lines.forEach((l, n) => {
      if (/^\s*(```|~~~)/.test(l)) open = open < 0 ? n : -1;
    });
    if (open >= 0) text = lines.slice(0, open).join("\n");
  }
  const { title, question, refs, body } = parseSliceFile(text);
  // A reply has no quoted question: a quote right under the title is the text's own.
  return { title, refs, body: question ? `${question.split("\n").map((l) => `> ${l}`).join("\n")}\n\n${body}`.trim() : body };
}

export const oneLine = (s: string) => s.trim().replace(/\s+/g, " ");

// The diff of a slice. It is cut by changes: a run of added and removed lines with nothing unchanged
// between them is in a slice whole or not at all, so a slice never shows half of a replacement.

/** A changed line within its file, as the viewed marks have it: `old:<n>` for a removed line, `new:<n>` for an added one. */
export const changeKey = (line: DiffLine) => (line.kind === "del" ? `old:${line.oldNumber}` : `new:${line.newNumber}`);

/** The changed lines of a file that a slice holds, by `changeKey`; `all`: the file as a whole. */
type Part = Set<string> | "all";

/** The runs of changed lines of a hunk, as `[first, last]` indices of its lines. */
function runs(hunk: Hunk): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  hunk.lines.forEach((line, i) => {
    if (line.kind === "context") return;
    if (i > 0 && hunk.lines[i - 1].kind !== "context") found.at(-1)![1] = i;
    else found.push([i, i]);
  });
  return found;
}

/**
 * What `refs` name of `diff`, by the path of the file. A range is in line numbers of the new version
 * (of the old one for a deleted file), as for `@diff`: it holds every change it touches, and a
 * removal right at its edge, which has no line of the new version to be named by.
 */
function parts(diff: DiffFile[], refs: DiffRef[]): Map<string, Part> {
  const found = new Map<string, Part>();
  for (const ref of refs) {
    const file = diff.find((f) => f.path === ref.path || f.oldPath === ref.path);
    if (!file || found.get(file.path) === "all") continue;
    if (ref.from === undefined || ref.to === undefined) {
      found.set(file.path, "all");
      continue;
    }
    const side = file.status === "deleted" ? "oldNumber" : "newNumber";
    const inRange = (l: DiffLine) => l[side] !== null && l[side]! >= ref.from! && l[side]! <= ref.to!;
    for (const hunk of file.hunks) {
      const first = hunk.lines.findIndex(inRange);
      if (first < 0) {
        // A hunk of removed lines alone (a diff without context) has no line to be named by: it is between
        // the lines `newStart` and `newStart + 1` of the new version, and in a range that holds either.
        const removal = side === "newNumber" && hunk.lines.length > 0 && hunk.lines.every((l) => l.kind === "del");
        if (removal && hunk.newStart >= ref.from - 1 && hunk.newStart <= ref.to) {
          let keys = found.get(file.path) as Set<string> | undefined;
          if (!keys) found.set(file.path, (keys = new Set()));
          for (const line of hunk.lines) keys.add(changeKey(line));
        }
        continue;
      }
      let last = hunk.lines.length - 1;
      while (!inRange(hunk.lines[last])) last--;
      for (const [start, end] of runs(hunk)) {
        const removal = hunk.lines.slice(start, end + 1).every((l) => l.kind === "del");
        if (!((start <= last && end >= first) || (removal && (end === first - 1 || start === last + 1)))) continue;
        let keys = found.get(file.path) as Set<string> | undefined;
        if (!keys) found.set(file.path, (keys = new Set()));
        for (const line of hunk.lines.slice(start, end + 1)) keys.add(changeKey(line));
      }
    }
  }
  return found;
}

/** Unchanged lines shown around a change of a slice. */
const CONTEXT = 3;

/**
 * `file` with only the changes `keep` says, each with the lines around it; the file itself when that is
 * all of them, null when it is none. It has the key of the file, so the reviewer's marks on it are the file's.
 */
function cutFile(file: DiffFile, keep: (key: string) => boolean): DiffFile | null {
  let all = true;
  const hunks = file.hunks.flatMap((hunk) => {
    const spans: Array<[number, number]> = [];
    for (const [start, end] of runs(hunk)) {
      if (!keep(changeKey(hunk.lines[start]))) {
        all = false;
        continue;
      }
      // The unchanged lines around it, never another change: one that is not kept is not shown as one.
      let from = start;
      while (from > 0 && start - from < CONTEXT && hunk.lines[from - 1].kind === "context") from--;
      let to = end + 1;
      while (to < hunk.lines.length && to - end - 1 < CONTEXT && hunk.lines[to].kind === "context") to++;
      const prev = spans.at(-1);
      if (prev && from <= prev[1]) prev[1] = to;
      else spans.push([from, to]);
    }
    return spans.map(([from, to]) => sliceHunk(hunk, from, to));
  });
  if (all) return file;
  if (hunks.length === 0) return null;
  const count = (kind: DiffLine["kind"]) => hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === kind).length, 0);
  return { ...file, hunks, additions: count("add"), deletions: count("del") };
}

/** The diff of a slice: what its `refs` name of the round's `diff`, the files in the order of the diff. */
export function sliceDiff(diff: DiffFile[], refs: DiffRef[]): DiffFile[] {
  if (refs.length === 0) return [];
  const named = parts(diff, refs);
  return diff.flatMap((file) => {
    const part = named.get(file.path);
    if (!part) return [];
    return (part === "all" ? file : cutFile(file, (key) => part.has(key))) ?? [];
  });
}

/** What none of `slices` (the `refs` of each) holds of `diff`: the diff of the "Other" slice. */
export function otherDiff(diff: DiffFile[], slices: DiffRef[][]): DiffFile[] {
  const named = slices.map((refs) => parts(diff, refs));
  return diff.flatMap((file) => {
    const held = named.flatMap((n) => n.get(file.path) ?? []);
    if (held.includes("all")) return [];
    // Without lines (an image, a rename alone) a file is held only as a whole.
    if (file.hunks.length === 0) return file;
    return cutFile(file, (key) => !held.some((part) => (part as Set<string>).has(key))) ?? [];
  });
}

/**
 * The slices whose diffs "Other" is what is left of: the written ones of those the agent named, once
 * none of them is still being written. A named slice that failed holds nothing, so its changes are in
 * "Other" (all of the change, when every one failed). Null: there is no "Other" (yet).
 */
export function otherOf<T extends { proposed: boolean; status: "writing" | "done" | "failed" }>(slices: T[]): T[] | null {
  const named = slices.filter((s) => s.proposed);
  return named.length === 0 || named.some((s) => s.status === "writing") ? null : named.filter((s) => s.status === "done");
}
