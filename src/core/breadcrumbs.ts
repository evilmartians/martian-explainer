import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import * as git from "./git.ts";
import type { Breadcrumb, BreadcrumbSource } from "./types.ts";

export type { Alternative, Breadcrumb, BreadcrumbSource } from "./types.ts";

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
 * (core/decisions.ts).
 *
 * This module is bundled into the plugin as a standalone file: it must not
 * import anything that pulls in npm packages.
 */

export const BREADCRUMBS_DIR = ".mex/breadcrumbs";

export const SOURCES = ["asked", "discussed", "default", "plan"] as const satisfies readonly BreadcrumbSource[];

/** What a writer supplies; the rest is filled in by `appendBreadcrumb`. */
export type BreadcrumbInput = Omit<Breadcrumb, "id" | "time" | "head">;

/**
 * The file name for a branch, one-to-one so that no two branches share a log:
 * `[A-Za-z0-9._-]` stays, every other byte of the UTF-8 name becomes `%XX`
 * (`feat/api` -> `feat%2Fapi`, while `feat-api` stays `feat-api`).
 */
export function breadcrumbsName(branch: string): string {
  return [...Buffer.from(branch, "utf8")]
    .map((byte) => (/[A-Za-z0-9._-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`))
    .join("");
}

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

/** Checks an entry from the agent or a hook; returns the problems, empty when it is fine. */
export function validateBreadcrumb(input: unknown): string[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return ["expected a JSON object"];
  const b = input as Record<string, unknown>;
  const problems: string[] = [];
  const text = (key: string, required: boolean) => {
    if (b[key] === undefined && !required) return;
    if (typeof b[key] !== "string" || !(b[key] as string).trim()) problems.push(`"${key}" must be a non-empty string`);
  };
  if (!SOURCES.includes(b.source as BreadcrumbSource)) problems.push(`"source" must be one of ${SOURCES.join(", ")}`);
  text("question", true);
  text("answer", true);
  text("reason", false);
  text("details", false);
  text("session", false);
  if (b.files !== undefined && !(Array.isArray(b.files) && b.files.every((f) => typeof f === "string"))) {
    problems.push(`"files" must be an array of strings`);
  }
  if (b.alternatives !== undefined) {
    const ok = Array.isArray(b.alternatives) && b.alternatives.every((a) =>
      typeof a === "object" && a !== null && typeof a.option === "string" && (a.note === undefined || typeof a.note === "string"));
    if (!ok) problems.push(`"alternatives" must be an array of {"option": string, "note"?: string}`);
  }
  const known = new Set(["source", "question", "answer", "reason", "alternatives", "files", "details", "session"]);
  for (const key of Object.keys(b)) if (!known.has(key)) problems.push(`unknown field "${key}"`);
  return problems;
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

/**
 * The entries of a log, oldest first. Lines that are not a valid entry (a
 * write cut short, a hand edit, an older format) are skipped: one bad line
 * must not cost the reviewer the rest of the log.
 */
export function readBreadcrumbs(file: string): Breadcrumb[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const entry: unknown = JSON.parse(line);
      return isBreadcrumb(entry) ? [entry] : [];
    } catch {
      return [];
    }
  });
}

/** A stored entry: what a writer supplies, valid, plus the fields `appendBreadcrumbs` fills in. */
function isBreadcrumb(entry: unknown): entry is Breadcrumb {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
  const { id, time, head, ...input } = entry as Record<string, unknown>;
  return typeof id === "string" && typeof time === "string" && (head === undefined || typeof head === "string") && validateBreadcrumb(input).length === 0;
}
