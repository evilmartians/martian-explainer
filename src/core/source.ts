import { readFile } from "node:fs/promises";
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
  const { stdout } = await promisify(execFile)("git", ["show", `${commit}:./${file}`], { cwd: projectDir, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function matchesDiff(file: DiffFile, lines: string[]): boolean {
  return file.hunks.every((h) => h.lines.every((l) => l.newNumber === null || lines[l.newNumber - 1] === l.text));
}
