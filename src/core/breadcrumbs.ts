import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import * as git from "./git.ts";

/**
 * Breadcrumbs: the questions that steered an implementation and their answers,
 * so a reviewer can check the decisions and not only the code.
 *
 * One append-only JSONL file per branch:
 *
 *   .mex/breadcrumbs/<branch>.jsonl   one Breadcrumb per line, oldest first
 *
 * Logging is opt-in per repository: the directory itself is the switch
 * (`mex breadcrumbs on` creates it). Without it the hooks do nothing.
 *
 * Entries come from two writers: the agent hooks (`mex hook`), which log
 * AskUserQuestion answers and approved plans with no help from the model, and
 * the agent itself (`mex breadcrumb`), which logs what only it knows about:
 * answers given in plain discussion and defaults it chose on its own.
 */

export const BREADCRUMBS_DIR = ".mex/breadcrumbs";

export const SOURCES = ["asked", "discussed", "default", "plan"] as const;
/**
 * - `asked`     the user picked an answer in AskUserQuestion (logged by the hook)
 * - `discussed` the user answered in conversation or a planning session (logged by the agent)
 * - `default`   the agent decided on its own; the ones a reviewer most needs to see
 * - `plan`      the user approved a plan in plan mode (logged by the hook)
 */
export type BreadcrumbSource = (typeof SOURCES)[number];

export interface Alternative {
  option: string;
  /** Why it was not chosen, or what it meant (the option's description for `asked`). */
  note?: string;
}

export interface Breadcrumb {
  id: string;
  time: string;
  source: BreadcrumbSource;
  /** The question, phrased so it stands on its own. */
  question: string;
  /** The decision, in one line. */
  answer: string;
  /** Why this answer: the user's words, or the agent's reasoning for a default. */
  reason?: string;
  alternatives?: Alternative[];
  /** Project-relative paths the decision shaped. */
  files?: string[];
  /** Longer markdown: the approved plan, the user's notes on an answer. */
  details?: string;
  /** HEAD when the entry was written, to place it among the commits. */
  head?: string;
  session?: string;
}

/** What a writer supplies; the rest is filled in by `appendBreadcrumb`. */
export type BreadcrumbInput = Omit<Breadcrumb, "id" | "time" | "head">;

/** The file name for a branch: anything outside `[A-Za-z0-9._-]` becomes `-` (`feat/x` -> `feat-x`). */
export function breadcrumbsName(branch: string): string {
  return branch.replace(/[^A-Za-z0-9._-]+/g, "-");
}

export interface BreadcrumbsLocation {
  projectDir: string;
  file: string;
  /** Whether logging is on in this repository: `.mex/breadcrumbs/` exists. */
  enabled: boolean;
}

/** The repository root and the log file for its current branch (`detached` on a detached HEAD); null outside git. */
export async function breadcrumbsLocation(cwd: string): Promise<BreadcrumbsLocation | null> {
  let projectDir: string;
  try {
    projectDir = (await git.git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    return null;
  }
  const branch = (await git.git(projectDir, ["branch", "--show-current"]).catch(() => "")).trim() || "detached";
  return {
    projectDir,
    file: path.join(projectDir, BREADCRUMBS_DIR, breadcrumbsName(branch) + ".jsonl"),
    enabled: existsSync(path.join(projectDir, BREADCRUMBS_DIR)),
  };
}

/** Turns logging on for the repository at `cwd`; null outside git. */
export async function enableBreadcrumbs(cwd: string): Promise<BreadcrumbsLocation | null> {
  const where = await breadcrumbsLocation(cwd);
  if (!where) return null;
  await mkdir(path.join(where.projectDir, BREADCRUMBS_DIR), { recursive: true });
  await git.excludeFromGit(where.projectDir, `${BREADCRUMBS_DIR}/`);
  return { ...where, enabled: true };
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
 * Appends entries to the current branch's log of the repository at `cwd`.
 * Returns the file, or null when there is no log to write to: outside git, or logging is off.
 */
export async function appendBreadcrumbs(cwd: string, inputs: BreadcrumbInput[]): Promise<string | null> {
  const where = await breadcrumbsLocation(cwd);
  if (!where?.enabled) return null;
  if (inputs.length === 0) return where.file;
  const head = (await git.git(where.projectDir, ["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim() || undefined;
  const time = new Date().toISOString();
  const lines = inputs.map((input) => JSON.stringify({ id: randomBytes(4).toString("hex"), time, ...input, head } satisfies Breadcrumb));
  await appendFile(where.file, lines.join("\n") + "\n");
  return where.file;
}

/** The entries of a log, oldest first. Lines that do not parse (a write cut short) are skipped. */
export function readBreadcrumbs(file: string): Breadcrumb[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as Breadcrumb];
    } catch {
      return [];
    }
  });
}
