import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import * as git from "../../../engine/git/git.ts";
import { REVIEWS_DIR } from "../../../engine/git/git.ts";
import { slugify, type ReviewMeta } from "../../../core/round.ts";
import { targetKind } from "./rounds.ts";
import { readThreadsFile } from "./threads.ts";
import { grillQuestions } from "../../../core/grill/questions.ts";
import type { GrillThread } from "../../../core/grill/types.ts";

/**
 * A grill (`/mex:grill`, experimental): an idea is taken apart into its open
 * questions before anything is built, and the user answers them in the UI.
 *
 * It is kept like a review with one round, so that the server and the other
 * `mex` commands work on it as they are, given its directory as `--review`
 * (it does not become the project's current target: a review may be open
 * next to it): `.mex/reviews/grill-<name>/01/` with
 *
 *   review.json   {subject, createdAt, grill: true}
 *   idea.md       the idea as the agent understood it; the page shows it
 *   threads.json  the questions: each is a thread (`Thread.grill`) with its discussion and answer
 *
 * There is no diff and there are no aspects. Running the same grill again
 * opens it with its questions and answers.
 */
export const IDEA_FILE = "idea.md";
const ROUND = "01";

export interface GrillOptions {
  projectDir: string;
  /** The idea in a line; the page's heading. */
  subject: string;
  /** What the grill is kept under (a task id, a few words); default: the subject. */
  name?: string;
  /** The idea in full, markdown. Written for a new grill; a saved one keeps its own. */
  idea?: string;
  /** Forget the saved grill of this name. */
  fresh?: boolean;
}

export interface GrillStart {
  /** The target directory, as `mex serve --review` takes it. */
  targetDir: string;
  /** The round directory, with `idea.md`. */
  dir: string;
  /** The grill was there already: its questions are in `questions`. */
  reopened: boolean;
  questions: GrillThread[];
}

/**
 * The target a grill is kept under: `grill-` and the slug of its name, or of
 * its subject. A slug drops what is not a Latin letter or a digit and stops
 * at about 40 characters, so two ideas could end up under one name (every
 * subject in another script, subjects that start alike); when the slug lost
 * anything, a few characters of a hash of the whole name tell them apart.
 */
export function grillTarget(opts: Pick<GrillOptions, "subject" | "name">): string {
  const source = opts.name ?? opts.subject;
  const slug = slugify(source);
  const whole = source.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).join("-");
  if (slug && slug === whole) return `grill-${slug}`;
  // A name with no word in it at all (symbols, emoji) is told apart by what it is written with.
  return `grill-${slug || "idea"}-${createHash("sha1").update(whole || source.trim()).digest("hex").slice(0, 6)}`;
}

/** The directory of a grill's target, as `mex serve --review` takes it. */
export function grillDir(opts: Pick<GrillOptions, "projectDir" | "subject" | "name">): string {
  return path.join(opts.projectDir, REVIEWS_DIR, grillTarget(opts));
}

export async function startGrill(opts: GrillOptions): Promise<GrillStart> {
  const targetDir = grillDir(opts);
  const dir = path.join(targetDir, ROUND);
  await git.excludeFromGit(opts.projectDir, `${REVIEWS_DIR}/`);
  // Before `--fresh` removes anything: a review that happens to have this name is not the grill's to delete.
  const kind = targetKind(targetDir);
  if (kind === "review") throw new Error(`${targetDir} is a review, not a grill`);
  if (opts.fresh) await rm(targetDir, { recursive: true, force: true });
  // A grill whose `review.json` cannot be read is written anew; its questions, when they can be read, are kept.
  const reopened = !opts.fresh && kind === "grill";
  if (!reopened) {
    await mkdir(dir, { recursive: true });
    const meta: ReviewMeta = { subject: opts.subject, createdAt: new Date().toISOString(), grill: true };
    await writeFile(path.join(dir, IDEA_FILE), (opts.idea?.trim() || opts.subject) + "\n");
    await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
  }
  return { targetDir, dir, reopened, questions: grillQuestions(readThreadsFile(dir).threads) };
}
