import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { MEDIA_DIR } from "../../../core/aspect.ts";
import { aspectSpecs, formatPreviousRound, relabelConflicts, reviewTarget, type AspectSpec, type ReviewMeta } from "../../../core/round.ts";
import { SLICES_DIR } from "../../../core/slice.ts";
import type { RoundInfo } from "../../../core/types.ts";
import * as git from "../../../engine/git/git.ts";
import { REVIEWS_DIR } from "../../../engine/git/git.ts";
import { clearTarget, currentTarget, listRounds, readAspects, readMetaSync, readOptional, roundInfo, targetKind, writeCurrent } from "./rounds.ts";
import { saveJson } from "./save.ts";
import { readThreadsFile } from "./threads.ts";

export interface StartOptions {
  /** Project root; the review directory is created under it. */
  projectDir: string;
  subject: string;
  /** Name of the target; rounds of the same target build on each other. Defaults to the slug of `subject`. */
  target?: string;
  /**
   * Where the change starts and ends (`head` may be `WORKTREE`). The round
   * reviews `merge-base(base, head)..head`, and the snapshot makes the next
   * round incremental. Without them the diff comes in `patch`.
   */
  base?: string;
  head?: string;
  patch?: string;
  /** Prompt files to copy in: for full rounds and for incremental ones. */
  aspectsFile: string;
  followupFile: string;
  /** A full round even when an earlier one could be built on. */
  full?: boolean;
  /** Forget the target's earlier rounds. */
  fresh?: boolean;
  /** A round without aspects: the reviewer gets the diff alone and asks questions on it. */
  diffOnly?: boolean;
  /** Keep the latest round's diff and subject; only refresh aspects.md. */
  reuse?: boolean;
  /**
   * The branch the change was made on, whose decision log the round shows
   * (e.g. a PR's head branch). Default: the checked-out branch when the round
   * reviews it (the working tree, a diff on stdin, or a head that is HEAD),
   * else none.
   */
  branch?: string | null;
  /** With `reuse`: remove all generated aspects instead of keeping them for overwrite. */
  clear?: boolean;
}

export interface StartResult {
  /** The round directory to write aspects into. */
  dir: string;
  round: RoundInfo;
  aspectsFile: string;
  aspects: AspectSpec[];
  /** Nothing changed since the latest round, which is returned as is. */
  unchanged?: boolean;
  /** With `--base AUTO`, for a new round of a branch that may be stacked on another one: what it was compared with. */
  auto?: git.AutoBase;
  /**
   * The round is full only because the base moved since the previous round
   * and git could not carry that round's snapshot over to the new base.
   */
  baseNotCarriedOver?: boolean;
}

/**
 * Starts a round. A target's first round, a round with `full`, and a round
 * without a git snapshot on either side review the whole change; otherwise
 * the round is incremental: it reviews the changes since the previous round's
 * snapshot. When nothing changed, the latest round is returned untouched,
 * unless it is a diff-only one and aspects are asked for now: then it gets its
 * prompt and is returned as a round to write, with its discussion kept.
 *
 * When the base moved between the two rounds (a rebase, a merge of the base
 * branch), `prev.head..head` would also hold everything the base gained. The
 * incremental diff then starts from the previous snapshot carried over to the
 * new base (`git.rebasedTree`), which leaves this round's own work, and for a
 * file that conflicted on the way, how the conflict was resolved. When git
 * cannot do that, the round reviews the whole change.
 */
export async function startReview(opts: StartOptions): Promise<StartResult> {
  if (opts.reuse) return reuseRound(opts);
  const name = reviewTarget(opts);
  const targetDir = path.join(opts.projectDir, REVIEWS_DIR, name);
  const refs = `refs/mex/${name}/`;
  const inGit = await git.excludeFromGit(opts.projectDir, `${REVIEWS_DIR}/`);
  if (targetKind(targetDir) === "grill") throw new Error(`${targetDir} is a grill, not a review: give the review another --target`);
  if (opts.fresh) {
    await clearTarget(targetDir);
    if (inGit) await git.unpinAll(opts.projectDir, refs);
  }

  let base: string | undefined;
  let head: string | undefined;
  let auto: git.AutoBase | null = null;
  let fullPatch = opts.patch ?? "";
  if (opts.base || opts.head) {
    if (!opts.base || !opts.head) throw new Error("--base and --head go together");
    head = await git.resolveCommit(opts.projectDir, opts.head);
    let against: string;
    if (opts.base === git.AUTO) ({ commit: against, found: auto } = await git.resolveAuto(opts.projectDir));
    else against = await git.resolveCommit(opts.projectDir, opts.base);
    base = await git.mergeBase(opts.projectDir, against, head);
    fullPatch = await git.diff(opts.projectDir, base, head);
  }
  if (!fullPatch.trim()) throw new Error("empty diff");

  const prevId = listRounds(targetDir).at(-1);
  const prev = prevId ? readMetaSync(path.join(targetDir, prevId)) : null;
  const unchanged = async (): Promise<StartResult> => {
    writeCurrent(opts.projectDir, name);
    const prevDir = path.join(targetDir, prevId!);
    if (!prev!.diffOnly || opts.diffOnly) return describeRound(targetDir, prevId!, opts, true);
    await dropDiffOnly(prevDir);
    await copyFile(promptFor(prev!, opts), path.join(prevDir, "aspects.md"));
    return describeRound(targetDir, prevId!, opts);
  };
  if (prevId && !opts.full && (await fullPatchOf(path.join(targetDir, prevId))) === fullPatch) return unchanged();

  const meta: ReviewMeta = { subject: opts.subject, createdAt: new Date().toISOString(), kind: "full", base, head, diffOnly: opts.diffOnly || undefined, branch: await reviewedBranch(opts, head) };
  let patch = fullPatch;
  let baseNotCarriedOver = false;
  if (prevId && prev?.head && head && !opts.full) {
    const baseMoved = prev.base !== base;
    const rebased = baseMoved ? await git.rebasedTree(opts.projectDir, prev.head, prev.base!, base!, head) : null;
    if (rebased) {
      patch = relabelConflicts(await git.diff(opts.projectDir, rebased.tree, head), { [prev.head]: `round ${prevId}`, [base!]: "new base" });
      meta.rebased = { conflicts: rebased.conflicts };
    } else if (!baseMoved) {
      patch = await git.diff(opts.projectDir, prev.head, head);
    } else {
      // Git could not carry the snapshot over, and `prev.head..head` would show the base's changes as the author's.
      baseNotCarriedOver = true;
    }
    if (!baseNotCarriedOver) {
      if (!patch.trim()) return unchanged();
      Object.assign(meta, { kind: "incremental", since: prevId });
    }
  }

  const id = String(Number(prevId ?? 0) + 1).padStart(2, "0");
  // Made under another name, so that the server, or a page, never finds half a round.
  const dir = path.join(targetDir, `.${id}.tmp`);
  await rm(dir, { recursive: true, force: true });
  await mkdir(path.join(dir, "aspects"), { recursive: true });
  await mkdir(path.join(dir, MEDIA_DIR), { recursive: true });
  await writeFile(path.join(dir, "diff.patch"), patch);
  if (meta.kind === "incremental") {
    await writeFile(path.join(dir, "full.patch"), fullPatch);
    await writeFile(path.join(dir, "previous.md"), await previousRound(targetDir, prevId!));
  }
  await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
  if (!meta.diffOnly) await copyFile(promptFor(meta, opts), path.join(dir, "aspects.md"));
  await rename(dir, path.join(targetDir, id));
  if (head) await git.pin(opts.projectDir, refs + id, head);
  writeCurrent(opts.projectDir, name);
  return { ...(await describeRound(targetDir, id, opts)), auto: auto ?? undefined, baseNotCarriedOver: baseNotCarriedOver || undefined };
}

/**
 * The branch whose decisions go with a round (see `StartOptions.branch`). A
 * head other than HEAD (a PR fetched without checking it out, an older
 * commit) gets none: the checked-out branch's log would not be about it.
 */
async function reviewedBranch(opts: StartOptions, head: string | undefined): Promise<string | null> {
  if (opts.branch !== undefined) return opts.branch;
  const local = opts.head === undefined || opts.head === git.WORKTREE || head === (await git.resolveCommit(opts.projectDir, "HEAD").catch(() => null));
  return local ? git.currentBranch(opts.projectDir) : null;
}

/**
 * The latest round of `target`, or of the current one, with a fresh copy of its prompt.
 * Generated aspects and their media are kept for overwrite (or all removed
 * with `clear`), except aspect files whose names the current prompt no longer
 * produces. A diff-only round stops being one.
 */
async function reuseRound(opts: StartOptions): Promise<StartResult> {
  const targetDir = opts.target ? path.join(opts.projectDir, REVIEWS_DIR, opts.target) : currentTarget(opts.projectDir);
  const id = targetDir && listRounds(targetDir).at(-1);
  if (!targetDir || !id) throw new Error(`Nothing to reuse: no review in ${path.join(opts.projectDir, REVIEWS_DIR)}`);
  const dir = path.join(targetDir, id);
  const aspectsFile = promptFor(readMetaSync(dir), opts);
  const aspects = aspectSpecs(await readFile(aspectsFile, "utf8"));
  const aspectsDir = path.join(dir, "aspects");
  const mediaDir = path.join(dir, MEDIA_DIR);
  if (opts.clear) {
    await rm(aspectsDir, { recursive: true, force: true });
    await rm(mediaDir, { recursive: true, force: true });
  }
  await mkdir(aspectsDir, { recursive: true });
  await mkdir(mediaDir, { recursive: true });
  for (const name of await readdir(aspectsDir)) {
    if (!aspects.some((a) => a.file === name)) await rm(path.join(aspectsDir, name), { force: true });
  }
  await copyFile(aspectsFile, path.join(dir, "aspects.md"));
  await dropDiffOnly(dir);
  return describeRound(targetDir, id, opts);
}

/** Aspects are asked for a diff-only round after all: from now on it is a round like any other. */
async function dropDiffOnly(dir: string): Promise<void> {
  const { diffOnly, ...meta } = readMetaSync(dir);
  if (diffOnly) saveJson(path.join(dir, "review.json"), meta);
}

async function describeRound(targetDir: string, id: string, opts: StartOptions, unchanged = false): Promise<StartResult> {
  const dir = path.join(targetDir, id);
  const aspectsFile = promptFor(readMetaSync(dir), opts);
  return {
    dir,
    round: roundInfo(targetDir, id),
    aspectsFile,
    aspects: aspectSpecs(await readOptional(path.join(dir, "aspects.md"))),
    unchanged: unchanged || undefined,
  };
}

function promptFor(meta: ReviewMeta, opts: Pick<StartOptions, "aspectsFile" | "followupFile">): string {
  return meta.kind === "incremental" ? opts.followupFile : opts.aspectsFile;
}

async function fullPatchOf(roundDir: string): Promise<string> {
  const full = path.join(roundDir, "full.patch");
  return readOptional(existsSync(full) ? full : path.join(roundDir, "diff.patch"));
}

async function previousRound(targetDir: string, id: string): Promise<string> {
  const dir = path.join(targetDir, id);
  const { threads, note } = readThreadsFile(dir);
  return formatPreviousRound({
    info: roundInfo(targetDir, id),
    aspects: (await readAspects(dir)).map((a) => a.source),
    hasSlices: existsSync(path.join(dir, SLICES_DIR)),
    threads,
    note,
  });
}
