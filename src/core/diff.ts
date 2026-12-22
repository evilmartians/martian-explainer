import type { DiffFile, DiffRef, DiffStatus, Gap, Hunk, DiffLine } from "./types.ts";

/**
 * Parses the output of `git diff` / `gh pr diff` (unified diff with git
 * extensions) into files and hunks. Lines are left unhighlighted (`html` is
 * empty); see `highlight.ts`.
 */
export function parseDiff(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  const lines = patch.split("\n");
  let i = 0;

  while (i < lines.length) {
    if (!lines[i].startsWith("diff --git ")) {
      i++;
      continue;
    }
    const file = emptyFile(parseGitHeader(lines[i]));
    i++;

    // Extended headers until `---`, `Binary files` or the next `diff --git`.
    while (i < lines.length && !lines[i].startsWith("diff --git ") && !lines[i].startsWith("--- ") && !lines[i].startsWith("@@")) {
      const line = lines[i];
      if (line.startsWith("new file mode")) file.status = "added";
      else if (line.startsWith("deleted file mode")) file.status = "deleted";
      else if (line.startsWith("rename from ")) {
        file.status = "renamed";
        file.oldPath = unquoted(line.slice("rename from ".length));
      } else if (line.startsWith("rename to ")) file.path = unquoted(line.slice("rename to ".length));
      else if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) file.binary = true;
      else if (line.startsWith("index ")) Object.assign(file, parseIndex(line));
      i++;
    }

    // `--- a/path` / `+++ b/path` (absent for binary and pure renames)
    if (i < lines.length && lines[i].startsWith("--- ")) {
      const oldName = stripPrefix(lines[i].slice(4));
      i++;
      if (i < lines.length && lines[i].startsWith("+++ ")) {
        const newName = stripPrefix(lines[i].slice(4));
        i++;
        if (oldName === null) file.status = "added";
        else if (newName === null) file.status = "deleted";
      }
    }

    while (i < lines.length && lines[i].startsWith("@@")) {
      const hunk = parseHunkHeader(lines[i]);
      i++;
      let oldN = hunk.oldStart;
      let newN = hunk.newStart;
      while (i < lines.length) {
        const line = lines[i];
        if (line.startsWith("@@") || line.startsWith("diff --git ")) break;
        if (line.startsWith("\\")) {
          i++; // "\ No newline at end of file"
          continue;
        }
        if (line === "" && i === lines.length - 1) break; // trailing newline of the patch
        const marker = line[0];
        const text = line.slice(1);
        let dl: DiffLine;
        if (marker === "+") {
          dl = { kind: "add", oldNumber: null, newNumber: newN++, text, html: "" };
          file.additions++;
        } else if (marker === "-") {
          dl = { kind: "del", oldNumber: oldN++, newNumber: null, text, html: "" };
          file.deletions++;
        } else {
          dl = { kind: "context", oldNumber: oldN++, newNumber: newN++, text, html: "" };
        }
        hunk.lines.push(dl);
        i++;
      }
      file.hunks.push(hunk);
    }

    file.noise = isNoise(file.path);
    file.key = fileKey(file);
    files.push(file);
  }
  return files;
}

/**
 * The unchanged lines around the hunks of a file with `lineCount` lines: one
 * gap before each hunk plus one after the last. A hunk with zero lines on a
 * side (pure addition or deletion) has its start pointing at the line before.
 */
export function diffGaps(hunks: Hunk[], lineCount: number): Gap[] {
  const gaps: Gap[] = [];
  let newPrev = 0;
  let oldPrev = 0;
  for (const h of hunks) {
    const newBegin = h.newLines ? h.newStart : h.newStart + 1;
    const oldBegin = h.oldLines ? h.oldStart : h.oldStart + 1;
    gaps.push({ start: newPrev + 1, end: newBegin - 1, offset: oldBegin - newBegin });
    newPrev = newBegin + h.newLines - 1;
    oldPrev = oldBegin + h.oldLines - 1;
  }
  gaps.push({ start: newPrev + 1, end: lineCount, offset: oldPrev - newPrev });
  return gaps;
}

/**
 * `diff --git a/old b/new`. Git quotes a path (C-style, in double quotes) when it contains non-ASCII or
 * control characters, but not for a space: `a/my file.png b/my file.png` is split in the middle, where
 * both halves name the same file. The names of a rename differ; its `rename from` / `rename to` lines
 * replace whatever was read here.
 */
function parseGitHeader(line: string): { oldPath: string; path: string } {
  const rest = line.slice("diff --git ".length);
  const mid = (rest.length - 1) / 2;
  if (rest[mid] === " " && !rest.startsWith('"')) {
    const oldPath = stripPrefix(rest.slice(0, mid));
    if (oldPath !== null && oldPath === stripPrefix(rest.slice(mid + 1))) return { oldPath, path: oldPath };
  }
  const m = rest.match(/^("(?:[^"\\]|\\.)*"|\S+(?: \S+)*?) ("(?:[^"\\]|\\.)*"|\S+(?: \S+)*)$/);
  if (m) return { oldPath: stripPrefix(m[1]) ?? m[1], path: stripPrefix(m[2]) ?? m[2] };
  return { oldPath: rest, path: rest };
}

/** `index 3f8d4b4..14649bd 100644`: the content before and after; all zeros stand for no file. */
function parseIndex(line: string): Pick<DiffFile, "oldBlob" | "newBlob"> {
  const m = line.match(/^index ([0-9a-f]{4,64})\.\.([0-9a-f]{4,64})(?: |$)/);
  const id = (s: string) => (/^0+$/.test(s) ? undefined : s);
  return m ? { oldBlob: id(m[1]), newBlob: id(m[2]) } : {};
}

function stripPrefix(name: string): string | null {
  let n = name.replace(/\t.*$/, ""); // some tools append a timestamp
  if (n.startsWith('"') && n.endsWith('"')) n = unquote(n);
  if (n === "/dev/null") return null;
  return n.replace(/^[ab]\//, "");
}

/** A path of a `rename from` / `rename to` line: quoted like the ones in the header, but with no `a/` prefix. */
function unquoted(name: string): string {
  return name.startsWith('"') && name.endsWith('"') ? unquote(name) : name;
}

/** Decodes git's C-style quoting: `"a\\303\\251 b"` -> `aé b`. */
function unquote(quoted: string): string {
  const bytes: number[] = [];
  const s = quoted.slice(1, -1);
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "\\") {
      bytes.push(...new TextEncoder().encode(s[i]));
      continue;
    }
    const next = s[++i];
    if (/[0-7]/.test(next)) {
      const oct = s.slice(i, i + 3);
      bytes.push(parseInt(oct, 8));
      i += 2;
    } else {
      const map: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, "\\": 92, '"': 34 };
      bytes.push(map[next] ?? next.charCodeAt(0));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function parseHunkHeader(line: string): Hunk {
  const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
  if (!m) throw new Error(`Bad hunk header: ${line}`);
  return {
    header: m[5].trim(),
    oldStart: Number(m[1]),
    oldLines: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]),
    newLines: m[4] === undefined ? 1 : Number(m[4]),
    lines: [],
  };
}

function emptyFile(p: { oldPath: string; path: string }): DiffFile {
  const status: DiffStatus = "modified";
  return { ...p, key: "", status, binary: false, noise: false, hunks: [], additions: 0, deletions: 0 };
}

/**
 * `DiffFile.key`: the path and an FNV-1a hash of the hunks; a collision only costs a wrongly kept mark.
 * A binary file has no hunks, so its content ids are hashed instead.
 */
function fileKey(file: DiffFile): string {
  let h = 0x811c9dc5;
  const add = (s: string) => {
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  };
  for (const hunk of file.hunks) {
    add(`@${hunk.oldStart},${hunk.newStart}`);
    for (const line of hunk.lines) add(line.kind[0] + line.text + "\n");
  }
  if (file.binary) add(`${file.oldBlob ?? ""}..${file.newBlob ?? ""}`);
  return `${file.path}@${(h >>> 0).toString(16)}`;
}

const NOISE = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|go\.sum|Package\.resolved|mix\.lock|flake\.lock)$/,
  /\.min\.(js|css)$/,
  /\.(snap|map)$/,
];

/**
 * Number of changes in a file: runs of added and deleted lines with nothing
 * unchanged between them. It is what the Code page steps through with j and k
 * and marks with `chg-start` (see `changeStarts` in Diff.tsx), counted from
 * the diff, so it is known for a file that is not rendered. The same in the
 * unified and the split view: pairing deletions with additions keeps a run in
 * one piece.
 */
export function changeCount(file: DiffFile): number {
  return file.hunks.reduce((n, hunk) => n + changeRuns(hunk).length, 0);
}

/** The changes of a hunk (see `changeCount`), as `[first, last]` indices of its lines. */
export function changeRuns(hunk: Hunk): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  hunk.lines.forEach((line, i) => {
    if (line.kind === "context") return;
    if (i > 0 && hunk.lines[i - 1].kind !== "context") found.at(-1)![1] = i;
    else found.push([i, i]);
  });
  return found;
}

/**
 * A changed line within its file: `old:<n>` for a removed line, `new:<n>` for an added one.
 * With the file's `key` it is what a viewed mark on a line is kept by (see core/viewed.ts).
 */
export const changeKey = (line: DiffLine) => (line.kind === "del" ? `old:${line.oldNumber}` : `new:${line.newNumber}`);

/** The file of the diff that `path` names: the one at that path now, else the one renamed from it. */
export const diffFile = (diff: DiffFile[], path: string) => diff.find((f) => f.path === path) ?? diff.find((f) => f.oldPath === path);

export function isNoise(path: string): boolean {
  return NOISE.some((re) => re.test(path));
}

/**
 * Parses `path`, `path:from-to` or `path:line` as written after `@diff`.
 * The path may contain spaces; a malformed range (`path:12-`) is rejected
 * rather than taken as part of the path.
 */
export function parseDiffRef(text: string): DiffRef | null {
  const t = text.trim();
  if (!t) return null;
  const colon = t.lastIndexOf(":");
  if (colon < 0) return { path: t };
  const path = t.slice(0, colon);
  const range = t.slice(colon + 1).match(/^(\d+)(?:-(\d+))?$/);
  if (!range) return /^[\d-]*$/.test(t.slice(colon + 1)) || !path ? null : { path: t };
  if (!path) return null;
  const from = Number(range[1]);
  return { path, from, to: range[2] !== undefined ? Number(range[2]) : from };
}

/** Context lines kept around a referenced range in embedded snippets. */
const SNIPPET_CONTEXT = 2;

/**
 * Resolves a `@diff` reference against the parsed diff: the file with only the
 * hunks overlapping the range, each trimmed to the range plus a little
 * context. Ranges are in new-file line numbers, or old-file numbers for
 * deleted files. Returns null when nothing matches.
 */
export function resolveDiffRef(diff: DiffFile[], ref: DiffRef): DiffFile | null {
  const file = diffFile(diff, ref.path);
  if (!file) return null;
  if (ref.from === undefined || ref.to === undefined) return file;
  const side = file.status === "deleted" ? "oldNumber" : "newNumber";
  const inRange = (l: DiffLine) => l[side] !== null && l[side]! >= ref.from! && l[side]! <= ref.to!;
  const hunks = file.hunks.flatMap((h) => {
    const first = h.lines.findIndex(inRange);
    if (first < 0) return [];
    const last = h.lines.length - 1 - [...h.lines].reverse().findIndex(inRange);
    return [sliceHunk(h, Math.max(0, first - SNIPPET_CONTEXT), Math.min(h.lines.length, last + 1 + SNIPPET_CONTEXT))];
  });
  if (hunks.length === 0) return null;
  return { ...file, hunks };
}

export function sliceHunk(hunk: Hunk, start: number, end: number): Hunk {
  const lines = hunk.lines.slice(start, end);
  return {
    header: hunk.header,
    oldStart: lines.find((l) => l.oldNumber !== null)?.oldNumber ?? hunk.oldStart,
    oldLines: lines.filter((l) => l.kind !== "add").length,
    newStart: lines.find((l) => l.newNumber !== null)?.newNumber ?? hunk.newStart,
    newLines: lines.filter((l) => l.kind !== "del").length,
    lines,
  };
}

/** The lines of a file, without the empty one after its last line break. */
export function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Whether these are the lines of the file as the diff left it. */
export function matchesDiff(file: DiffFile, lines: string[]): boolean {
  return file.hunks.every((h) => h.lines.every((l) => l.newNumber === null || lines[l.newNumber - 1] === l.text));
}
