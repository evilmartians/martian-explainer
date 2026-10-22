import type { DiffFile, DiffRef, DiffStatus, Hunk, DiffLine } from "./types.ts";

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
        file.oldPath = line.slice("rename from ".length);
      } else if (line.startsWith("rename to ")) file.path = line.slice("rename to ".length);
      else if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) file.binary = true;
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
    files.push(file);
  }
  return files;
}

function parseGitHeader(line: string): { oldPath: string; path: string } {
  // `diff --git a/old b/new`. Paths with spaces are rare in git output since
  // git quotes them; good enough for a prototype.
  const rest = line.slice("diff --git ".length);
  const m = rest.match(/^a\/(.+?) b\/(.+)$/);
  if (m) return { oldPath: m[1], path: m[2] };
  const [a, b] = rest.split(" ");
  return { oldPath: stripPrefix(a) ?? a, path: stripPrefix(b ?? a) ?? b ?? a };
}

function stripPrefix(name: string): string | null {
  const n = name.replace(/\t.*$/, ""); // some tools append a timestamp
  if (n === "/dev/null") return null;
  return n.replace(/^[ab]\//, "");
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
  return { ...p, status, binary: false, noise: false, hunks: [], additions: 0, deletions: 0 };
}

const NOISE = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|go\.sum|Package\.resolved|mix\.lock|flake\.lock)$/,
  /\.min\.(js|css)$/,
  /\.(snap|map)$/,
];

export function isNoise(path: string): boolean {
  return NOISE.some((re) => re.test(path));
}

/** Parses `path`, `path:from-to` or `path:line` as written after `@diff`. */
export function parseDiffRef(text: string): DiffRef | null {
  const m = text.trim().match(/^([^\s:]+)(?::(\d+)(?:-(\d+))?)?$/);
  if (!m) return null;
  const ref: DiffRef = { path: m[1] };
  if (m[2] !== undefined) {
    ref.from = Number(m[2]);
    ref.to = m[3] !== undefined ? Number(m[3]) : ref.from;
  }
  return ref;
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
  const file = diff.find((f) => f.path === ref.path || f.oldPath === ref.path);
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

function sliceHunk(hunk: Hunk, start: number, end: number): Hunk {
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
