import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { breadcrumbsName, parseBreadcrumbs, validateBreadcrumb, type BreadcrumbInput } from "../../../core/breadcrumbs.ts";
import { type Breadcrumb } from "../../../core/types.ts";
import * as git from "../../../engine/git/git.ts";

/**
 * Breadcrumbs: the questions that steered an implementation and their answers,
 * so a reviewer can check the decisions and not only the code.
 *
 * One append-only JSONL file per branch:
 *
 *   .mex/breadcrumbs/<branch>.jsonl   one Breadcrumb per line, oldest first
 *
 * Entries come from the mex-breadcrumbs plugin (plugins/breadcrumbs), which a
 * project opts into by enabling it: its hooks log AskUserQuestion answers and
 * approved plans with no help from the model, and the agent itself logs what
 * only it knows about (`breadcrumbs log`): answers given in plain discussion
 * and defaults it chose on its own. The mex review UI reads the log
 * (decisions.ts).
 *
 * This module is bundled into the plugin as a standalone file: it must not
 * import anything that pulls in npm packages.
 */

export const BREADCRUMBS_DIR = ".mex/breadcrumbs";

export interface BreadcrumbsLocation {
  projectDir: string;
  /** The checked-out branch; null on a detached HEAD. */
  branch: string | null;
  /** Its log; null on a detached HEAD, where nothing is logged: a decision there belongs to no branch a review could show. */
  file: string | null;
}

/** The repository root and the log of its current branch; null outside git. */
export async function breadcrumbsLocation(cwd: string): Promise<BreadcrumbsLocation | null> {
  let projectDir: string;
  try {
    projectDir = (await git.git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    return null;
  }
  const branch = await git.currentBranch(projectDir);
  return { projectDir, branch, file: branch === null ? null : breadcrumbsFile(projectDir, branch) };
}

/** The log of `branch` in a project. */
export function breadcrumbsFile(projectDir: string, branch: string): string {
  return path.join(projectDir, BREADCRUMBS_DIR, breadcrumbsName(branch) + ".jsonl");
}

/**
 * Appends entries to the current branch's log of the repository at `cwd`,
 * creating the log (excluded from git) on the first write. Entries that do
 * not validate are dropped, so the log only ever holds readable ones. Returns
 * the file, or null when there is no log to write to: outside git or on a
 * detached HEAD.
 */
export async function appendBreadcrumbs(cwd: string, inputs: BreadcrumbInput[]): Promise<string | null> {
  const where = await breadcrumbsLocation(cwd);
  if (!where?.file) return null;
  const valid = inputs.filter((input) => validateBreadcrumb(input).length === 0);
  if (valid.length === 0) return where.file;
  const head = (await git.git(where.projectDir, ["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim() || undefined;
  const time = new Date().toISOString();
  const lines = valid.map((input) => JSON.stringify({ id: randomBytes(4).toString("hex"), time, ...input, head } satisfies Breadcrumb));
  await mkdir(path.dirname(where.file), { recursive: true });
  await git.excludeFromGit(where.projectDir, `${BREADCRUMBS_DIR}/`);
  await appendFile(where.file, lines.join("\n") + "\n");
  return where.file;
}

/** The entries of a log, oldest first; none when there is no log. */
export function readBreadcrumbs(file: string): Breadcrumb[] {
  return existsSync(file) ? parseBreadcrumbs(readFileSync(file, "utf8")) : [];
}
