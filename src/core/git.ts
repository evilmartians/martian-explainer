import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/** Runs git in `cwd` and returns its stdout. */
export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)("git", args, { cwd, maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

/** The checked-out branch, or null on a detached HEAD or outside git. */
export async function currentBranch(cwd: string): Promise<string | null> {
  return (await git(cwd, ["branch", "--show-current"]).catch(() => "")).trim() || null;
}

/** Pseudo revision for the working tree (tracked files, staged or not), as `git diff HEAD` sees it. */
export const WORKTREE = "WORKTREE";

/**
 * The commit a revision points to. `WORKTREE` is snapshotted with
 * `git stash create`, which makes a commit object without touching the stash
 * list (HEAD itself when there is nothing uncommitted).
 */
export async function resolveCommit(cwd: string, rev: string): Promise<string> {
  if (rev === WORKTREE) {
    const stash = (await git(cwd, ["stash", "create"])).trim();
    return stash || resolveCommit(cwd, "HEAD");
  }
  return (await git(cwd, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).catch(() => "")).trim() || fail(`not a commit: ${rev}`);
}

export async function mergeBase(cwd: string, a: string, b: string): Promise<string> {
  return (await git(cwd, ["merge-base", a, b])).trim();
}

/** `git diff from to [-- paths]` in the format the parser expects, whatever the user's git config says. */
export async function diff(cwd: string, from: string, to: string, paths: string[] = []): Promise<string> {
  const args = ["diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", from, to];
  return git(cwd, paths.length > 0 ? [...args, "--", ...paths] : args);
}

export async function changedPaths(cwd: string, from: string, to: string): Promise<string[]> {
  return (await git(cwd, ["diff", "--name-only", "--no-renames", from, to])).split("\n").filter(Boolean);
}

/** Pins `commit` so gc never collects a snapshot that only a review refers to. */
export async function pin(cwd: string, ref: string, commit: string): Promise<void> {
  await git(cwd, ["update-ref", ref, commit]);
}

export async function unpinAll(cwd: string, prefix: string): Promise<void> {
  const refs = (await git(cwd, ["for-each-ref", "--format=%(refname)", prefix]).catch(() => "")).split("\n").filter(Boolean);
  for (const ref of refs) await git(cwd, ["update-ref", "-d", ref]);
}

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Adds `entry` (a directory under `.mex/`, with a trailing slash) to the
 * repository's `info/exclude` so it never shows up in the project's own diff.
 * Resolved through git because `.git` is a file in worktrees. Returns false
 * outside a git repository.
 */
export async function excludeFromGit(projectDir: string, entry: string): Promise<boolean> {
  let exclude: string;
  try {
    exclude = path.resolve(projectDir, (await git(projectDir, ["rev-parse", "--git-path", "info/exclude"])).trim());
  } catch {
    return false;
  }
  const current = existsSync(exclude) ? await readFile(exclude, "utf8") : "";
  if (current.split("\n").some((l) => l.trim() === entry || l.trim() === ".mex/")) return true;
  await mkdir(path.dirname(exclude), { recursive: true });
  await appendFile(exclude, (current.endsWith("\n") || current === "" ? "" : "\n") + entry + "\n");
  return true;
}
