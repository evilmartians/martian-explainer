import { readFile, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { DiffFile } from "./types.ts";

/**
 * The full new version of a changed file, used to expand the context around
 * hunks. Candidates are the round's snapshot `head` (when the round has one),
 * the working tree and HEAD of the reviewed project; the first one whose lines
 * match every new-side line of the diff wins, so a diff that is not of the
 * checked-out code (e.g. a PR from another branch) gets no source rather than
 * wrong lines.
 */
export async function readSource(projectDir: string, file: DiffFile, head?: string): Promise<string[] | null> {
  if (file.binary || file.status === "deleted") return null;
  const full = path.resolve(projectDir, file.path);
  if (!full.startsWith(projectDir + path.sep)) return null;
  const candidates = [() => readFile(full, "utf8"), () => fromCommit(projectDir, "HEAD", file.path)];
  if (head) candidates.unshift(() => fromCommit(projectDir, head, file.path));
  for (const read of candidates) {
    const text = await read().catch(() => null);
    if (text === null) continue;
    const lines = splitLines(text);
    if (matchesDiff(file, lines)) return lines;
  }
  return null;
}

async function fromCommit(projectDir: string, commit: string, file: string): Promise<string> {
  // `<commit>:./path` is resolved relative to the cwd, which is the project root.
  const { stdout } = await promisify(execFile)("git", ["show", `${commit}:./${file}`], { cwd: projectDir, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return stdout;
}

/**
 * The content git keeps under `id` (a blob id as a diff's `index` line has it, possibly abbreviated), for the
 * images of a diff. Read from the round's own `blobs/<id>` when it has one (the fixtures have no project),
 * else from the objects of the reviewed project. Null when it is in neither: a diff that came on stdin may
 * name objects that were never fetched.
 */
export async function readBlob(roundDir: string, projectDir: string | null, id: string): Promise<Buffer | null> {
  if (!BLOB_ID.test(id)) return null;
  const saved = await readFile(path.join(roundDir, BLOBS_DIR, id)).catch(() => null);
  if (saved || !projectDir) return saved;
  return catFile(projectDir, "blob", id).catch(() => null);
}

/** The length in bytes of what `readBlob` gives for the same arguments, without reading it; null likewise. */
export async function blobSize(roundDir: string, projectDir: string | null, id: string): Promise<number | null> {
  if (!BLOB_ID.test(id)) return null;
  const saved = await stat(path.join(roundDir, BLOBS_DIR, id)).catch(() => null);
  if (saved?.isFile()) return saved.size;
  if (!projectDir) return null;
  // `cat-file -s` alone answers for a tree or a commit too, and for a blob too large to be read.
  const type = await catFile(projectDir, "-t", id).catch(() => null);
  if (type?.toString().trim() !== "blob") return null;
  const size = await catFile(projectDir, "-s", id).then(
    (out) => parseInt(out.toString(), 10),
    () => NaN,
  );
  return size <= MAX_BLOB ? size : null;
}

const BLOB_ID = /^[0-9a-f]{4,64}$/;
const MAX_BLOB = 64 * 1024 * 1024;

/** An abbreviated id (a diff that came on stdin) may fit a commit or a tree too: only blobs are looked at. */
async function catFile(projectDir: string, what: "blob" | "-t" | "-s", id: string): Promise<Buffer> {
  const { stdout } = await promisify(execFile)("git", ["-c", "core.disambiguate=blob", "cat-file", what, id], { cwd: projectDir, encoding: "buffer", maxBuffer: MAX_BLOB, windowsHide: true });
  return stdout;
}

export const BLOBS_DIR = "blobs";

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function matchesDiff(file: DiffFile, lines: string[]): boolean {
  return file.hunks.every((h) => h.lines.every((l) => l.newNumber === null || lines[l.newNumber - 1] === l.text));
}
