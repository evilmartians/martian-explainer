import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import * as git from "./git.ts";
import { questionsOf } from "./grillQuestion.ts";
import { REVIEWS_DIR, readMetaSync, slugify, writeCurrent, type ReviewMeta } from "./review.ts";
import { readThreadsFile } from "./threads.ts";
import type { Thread } from "./types.ts";

/**
 * A grill (`/mex:grill`, experimental): an idea is taken apart into its open
 * questions before anything is built, and the user answers them in the UI.
 *
 * It is kept like a review with one round, so that the server and the other
 * `mex` commands work on it as they are: `.mex/reviews/grill-<name>/01/` with
 *
 *   review.json   {subject, createdAt, grill: true}
 *   idea.md       the idea as the agent understood it; the page shows it
 *   threads.json  the questions: each is a thread (`Thread.question`) with its discussion and answer
 *
 * There is no diff and there are no aspects. Running the same grill again
 * opens it with its questions and answers.
 */
export const IDEA_FILE = "idea.md"; // also in review.ts, which shows it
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
  questions: Thread[];
}

export async function startGrill(opts: GrillOptions): Promise<GrillStart> {
  const name = `grill-${slugify(opts.name ?? opts.subject) || "idea"}`;
  const targetDir = path.join(opts.projectDir, REVIEWS_DIR, name);
  const dir = path.join(targetDir, ROUND);
  await git.excludeFromGit(opts.projectDir, `${REVIEWS_DIR}/`);
  if (opts.fresh) await rm(targetDir, { recursive: true, force: true });
  const reopened = existsSync(path.join(dir, "review.json"));
  if (reopened && !readMetaSync(dir).grill) throw new Error(`${targetDir} is a review, not a grill`);
  if (!reopened) {
    await mkdir(dir, { recursive: true });
    const meta: ReviewMeta = { subject: opts.subject, createdAt: new Date().toISOString(), grill: true };
    await writeFile(path.join(dir, IDEA_FILE), (opts.idea?.trim() || opts.subject) + "\n");
    await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
  }
  await writeCurrent(opts.projectDir, name);
  return { targetDir, dir, reopened, questions: questionsOf(readThreadsFile(dir).threads) };
}
