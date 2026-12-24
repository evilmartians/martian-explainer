import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Runs git in `cwd` and returns its stdout. Every git process is started by this function or by `gitBytes`:
 * the review server has no console on Windows, where a child started without `windowsHide` opens a window.
 */
export async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await promisify(execFile)("git", args, { cwd, maxBuffer: 256 * 1024 * 1024, env: env && { ...process.env, ...env }, windowsHide: true });
  return stdout;
}

/** The same with the stdout as bytes (a blob need not be text); fails when it is longer than `maxBytes`. */
export async function gitBytes(cwd: string, args: string[], maxBytes: number): Promise<Buffer> {
  const { stdout } = await promisify(execFile)("git", args, { cwd, encoding: "buffer", maxBuffer: maxBytes, windowsHide: true });
  return stdout;
}

/** The checked-out branch, or null on a detached HEAD or outside git. */
export async function currentBranch(cwd: string): Promise<string | null> {
  return (await git(cwd, ["branch", "--show-current"]).catch(() => "")).trim() || null;
}

/** Where reviews are kept, relative to the directory `mex` runs in. */
export const REVIEWS_DIR = ".mex/reviews";

/** Pseudo revision for the working tree: tracked files, staged or not, and untracked ones that are not ignored. */
export const WORKTREE = "WORKTREE";

/** Pseudo revision for the branch a change is made against: `main`, or `master` in a repository without `main`. */
export const MAIN = "MAIN";

/** Pseudo revision for what the checked-out branch is made against: `MAIN`, or the branch it is stacked on. See `resolveAuto`. */
export const AUTO = "AUTO";

const verify = async (cwd: string, rev: string) => (await git(cwd, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).catch(() => "")).trim();

/** The commit a revision points to. `WORKTREE` is snapshotted, see `snapshotWorktree`; `MAIN` is `main` or `master`; for `AUTO` see `resolveAuto`. */
export async function resolveCommit(cwd: string, rev: string): Promise<string> {
  if (rev === WORKTREE) return snapshotWorktree(cwd);
  if (rev === AUTO) return (await resolveAuto(cwd)).commit;
  if (rev === MAIN) return (await verify(cwd, "main")) || (await verify(cwd, "master")) || fail("no main or master branch here: give --base a revision");
  return (await verify(cwd, rev)) || fail(`not a commit: ${rev}`);
}

/** What `AUTO` came to: the base of the branch's pull request, or `MAIN` with the branch it may be stacked on. */
export type AutoBase = { pr: number; base: string } | { maybeOn: string };

/**
 * What `AUTO` stands for. A branch that by the local history may be stacked on another one is compared with the
 * base of its open pull request; every other branch with `MAIN`, without a network call. The local guess is
 * never the base itself: a leftover backup branch looks the same as a stack, and the diff would lack the
 * author's own commits. When `gh` cannot tell (not installed, no pull request, another hosting, slow), the base
 * is `MAIN` and `found` has the guess, for a hint to the user. `found` is null when nothing looks like a stack.
 */
export async function resolveAuto(cwd: string): Promise<{ commit: string; found: AutoBase | null }> {
  const main = await resolveCommit(cwd, MAIN);
  const below = await branchBelow(cwd, main);
  if (!below) return { commit: main, found: null };
  const pr = await openPr(cwd);
  if (pr) {
    // The local branch may be ahead of the remote one or behind it: the base is the latest commit shared with either.
    const refs = (await git(cwd, ["for-each-ref", "--format=%(refname)", `refs/heads/${pr.baseRefName}`, `refs/remotes/*/${pr.baseRefName}`])).split("\n").filter(Boolean);
    const commit = refs.length > 0 ? (await git(cwd, ["merge-base", "HEAD", ...refs]).catch(() => "")).trim() : "";
    if (commit) return { commit, found: { pr: pr.number, base: pr.baseRefName } };
  }
  return { commit: main, found: { maybeOn: below } };
}

/**
 * The branch the checked-out one may be stacked on: from HEAD back to `main` along first parents, the first
 * commit that is the tip of another branch, local or remote-tracking. Null when there is none, which is also so
 * when the branch below was amended or has commits this one lacks.
 */
async function branchBelow(cwd: string, main: string): Promise<string | null> {
  const own = await currentBranch(cwd);
  const [, ...commits] = (await git(cwd, ["rev-list", "--first-parent", "HEAD", `^${main}`])).split("\n").filter(Boolean);
  if (!own || commits.length === 0) return null;
  const tips = new Map<string, string>();
  for (const line of (await git(cwd, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes"])).split("\n").filter(Boolean)) {
    const [commit, ref] = line.split(" ");
    const branch = ref.replace(/^refs\/(heads|remotes\/[^/]+)\//, "");
    // `main` itself may be newer on the remote. Local branches are listed first and keep their name.
    if (![own, "main", "master", "HEAD"].includes(branch) && !tips.has(commit)) tips.set(commit, ref.replace(/^refs\/(heads|remotes)\//, ""));
  }
  const tip = commits.find((commit) => tips.has(commit));
  return tip ? tips.get(tip)! : null;
}

/** The open pull request of the checked-out branch, or null when `gh` does not name one soon: the reviewer is waiting. */
async function openPr(cwd: string): Promise<{ number: number; baseRefName: string } | null> {
  try {
    const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" };
    const { stdout } = await promisify(execFile)("gh", ["pr", "view", "--json", "number,state,baseRefName"], { cwd, env, timeout: 3000, windowsHide: true });
    const pr = JSON.parse(stdout) as { number: number; state: string; baseRefName: string };
    return pr.state === "OPEN" && pr.baseRefName ? pr : null;
  } catch {
    return null;
  }
}

const SNAPSHOT_IDENTITY = {
  GIT_AUTHOR_NAME: "mex",
  GIT_AUTHOR_EMAIL: "mex@localhost",
  GIT_COMMITTER_NAME: "mex",
  GIT_COMMITTER_EMAIL: "mex@localhost",
};

/**
 * A commit on top of HEAD with the working tree as it is on disk (HEAD itself
 * when nothing differs). `git stash create` would leave out untracked files,
 * so everything is staged into a throwaway index instead: the real index, the
 * stash list and the working tree are not touched. The index starts as a copy
 * of the real one, which keeps git from rehashing unchanged files.
 *
 * Left out, besides what git ignores: mex's own review directories (at any
 * depth: `cwd` may be a subdirectory, where the `info/exclude` entry does not
 * reach) and untracked nested repositories, which git could only add as a
 * gitlink, or not at all while they have no commit.
 */
async function snapshotWorktree(cwd: string): Promise<string> {
  const head = await resolveCommit(cwd, "HEAD");
  const tmp = await mkdtemp(path.join(tmpdir(), "mex-index-"));
  try {
    const env = { ...SNAPSHOT_IDENTITY, GIT_INDEX_FILE: path.join(tmp, "index") };
    const index = path.resolve(cwd, (await git(cwd, ["rev-parse", "--git-path", "index"])).trim());
    if (existsSync(index)) {
      // Git takes a file whose mtime is not older than the index for possibly changed and rehashes it.
      // A copy made now would be newer than a just-edited file, so it keeps the original's time, rounded down.
      const written = Math.floor((await stat(index)).mtimeMs / 1000);
      await copyFile(index, env.GIT_INDEX_FILE);
      await utimes(env.GIT_INDEX_FILE, written, written);
    }
    const nested = (await git(cwd, ["ls-files", "--others", "--exclude-standard", "--full-name", "-z", "--", ":(top)"], env))
      .split("\0")
      .filter((p) => p.endsWith("/"));
    const skip = [`:(top,exclude,glob)**/${REVIEWS_DIR}/**`, ...nested.map((p) => `:(top,exclude,literal)${p.slice(0, -1)}`)];
    await git(cwd, ["add", "--all", "--", ":(top)", ...skip], env);
    const tree = (await git(cwd, ["write-tree"], env)).trim();
    if (tree === (await git(cwd, ["rev-parse", `${head}^{tree}`])).trim()) return head;
    return (await git(cwd, ["commit-tree", tree, "-p", head, "-m", "mex: working tree snapshot"], env)).trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export async function mergeBase(cwd: string, a: string, b: string): Promise<string> {
  return (await git(cwd, ["merge-base", a, b])).trim();
}

/**
 * The tree `commit` would have had if its change had been made on `newBase`
 * instead of `oldBase`, built without touching the working tree or any ref.
 * A diff from that tree to `head`, the state of the change now, holds none of
 * what `newBase` brought in. The tree is built the way `head` got onto the
 * new base:
 *
 * - `newBase` is ahead of `oldBase` and itself part of `commit`'s history (the
 *   base moved forward into the change): nothing came with it, the tree is
 *   `commit`'s own.
 * - `commit` is no longer part of `head`'s history, so the change was rebased:
 *   its commits are replayed onto `newBase` one by one (`replayedTree`).
 * - otherwise the base was merged in, or the replay was not possible: one
 *   merge of `commit` and `newBase`. Its ancestor is `oldBase`, or, when the
 *   base moved forward and took commits of the change with it, the later
 *   commit that git itself merges the two from.
 *
 * The two differ when `newBase` already holds an earlier state of lines the
 * change went on to edit (its first commits were merged or cherry-picked
 * there): a rebase goes through, the one merge conflicts.
 *
 * `conflicts` lists the files the one merge could not do. Their text
 * conflicts are left in the tree as conflict markers labelled with `commit`
 * and `newBase` as given here, so a diff from it shows how each was resolved
 * (what `git show --remerge-diff` does for a merge commit). A file changed on
 * one side and deleted on the other is listed too, but has no markers: the
 * tree holds the changed version.
 *
 * Null when git cannot do it: it is older than 2.40 (no `--merge-base`), or
 * a command fails for another reason, such as a commit that no longer exists.
 */
export async function rebasedTree(
  cwd: string,
  commit: string,
  oldBase: string,
  newBase: string,
  head: string,
): Promise<{ tree: string; conflicts: string[] } | null> {
  try {
    const forward = await isAncestor(cwd, oldBase, newBase);
    if (forward && (await isAncestor(cwd, newBase, commit))) return { tree: await treeOf(cwd, commit), conflicts: [] };
    if (!(await isAncestor(cwd, commit, head))) {
      const replayed = await replayedTree(cwd, commit, oldBase, newBase).catch(() => null);
      if (replayed) return { tree: replayed, conflicts: [] };
    }
    const common = forward ? await mergeBase(cwd, commit, newBase) : oldBase;
    const ancestor = (await isAncestor(cwd, oldBase, common)) ? common : oldBase;
    // The two-part markers, whatever `merge.conflictStyle` the user has.
    const args = ["-c", "merge.conflictStyle=merge", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", `--merge-base=${ancestor}`, commit, newBase];
    // Exit code 1 is a merge with conflicts: the tree is written all the same.
    const out: string = await git(cwd, args).catch((err) => (err.code === 1 && typeof err.stdout === "string" ? err.stdout : ""));
    const [tree, ...conflicts] = out.split("\0").filter(Boolean);
    return OBJECT_ID.test(tree ?? "") ? { tree, conflicts: [...new Set(conflicts)] } : null;
  } catch {
    return null;
  }
}

const OBJECT_ID = /^[0-9a-f]{40,64}$/;

async function treeOf(cwd: string, commit: string): Promise<string> {
  return (await git(cwd, ["rev-parse", "--verify", `${commit}^{tree}`])).trim();
}

/** Whether `ancestor` is `commit` or in its history. Throws when either does not exist. */
async function isAncestor(cwd: string, ancestor: string, commit: string): Promise<boolean> {
  return git(cwd, ["merge-base", "--is-ancestor", ancestor, commit]).then(
    () => true,
    (err) => (err.code === 1 ? false : Promise.reject(err)),
  );
}

/**
 * The tree `git rebase --onto newBase oldBase` ends with for `commit`. The
 * commits replayed are the ones rebase takes: those after `oldBase` that
 * `newBase` neither contains nor has a copy of (the same patch). Each is merged onto the result of the one before, with
 * its parent as the ancestor. Null when a commit conflicts or is a merge. The
 * commits made on the way are referenced by nothing.
 */
async function replayedTree(cwd: string, commit: string, oldBase: string, newBase: string): Promise<string | null> {
  const picks = (await git(cwd, ["rev-list", "--reverse", "--cherry-pick", "--right-only", "--parents", `${newBase}...${commit}`, `^${oldBase}`]))
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "));
  let onto = newBase;
  for (const [picked, ...parents] of picks) {
    if (parents.length !== 1) return null;
    const tree = (await git(cwd, ["merge-tree", "--write-tree", "--no-messages", `--merge-base=${parents[0]}`, onto, picked]).catch(() => "")).trim();
    if (!OBJECT_ID.test(tree)) return null;
    onto = (await git(cwd, ["commit-tree", tree, "-p", onto, "-m", "mex: replayed commit"], SNAPSHOT_IDENTITY)).trim();
  }
  return treeOf(cwd, onto);
}

/**
 * `git diff from to` in the format the parser expects, whatever the user's git config says. The `index` lines
 * have the blob ids in full: an abbreviation may stop being unique as the repository grows, and the images of
 * the diff are read by these ids (see `readBlob` in source.ts).
 */
export async function diff(cwd: string, from: string, to: string): Promise<string> {
  return git(cwd, ["diff", "--no-color", "--no-ext-diff", "--full-index", "--src-prefix=a/", "--dst-prefix=b/", from, to]);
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
