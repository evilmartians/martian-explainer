import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { DiffFile } from "./types.ts";

/**
 * The full new version of a changed file, used to expand the context around
 * hunks. Candidates are the working tree and HEAD of the reviewed project; the
 * first one whose lines match every new-side line of the diff wins, so a diff
 * that is not of the checked-out code (e.g. a PR from another branch) gets no
 * source rather than wrong lines.
 */
export async function readSource(projectDir: string, file: DiffFile): Promise<string[] | null> {
  if (file.binary || file.status === "deleted") return null;
  const full = path.resolve(projectDir, file.path);
  if (!full.startsWith(projectDir + path.sep)) return null;
  for (const read of [() => readFile(full, "utf8"), () => fromHead(projectDir, file.path)]) {
    const text = await read().catch(() => null);
    if (text === null) continue;
    const lines = splitLines(text);
    if (matchesDiff(file, lines)) return lines;
  }
  return null;
}

async function fromHead(projectDir: string, file: string): Promise<string> {
  // `HEAD:./path` is resolved relative to the cwd, which is the project root.
  const { stdout } = await promisify(execFile)("git", ["show", `HEAD:./${file}`], { cwd: projectDir, maxBuffer: 64 * 1024 * 1024 });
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
