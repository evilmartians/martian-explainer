import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import * as git from "./git.ts";
import { renderInline, renderMarkdown } from "./aspect.ts";
import { projectDirOf, readMetaSync } from "./review.ts";
import type { Breadcrumb, BreadcrumbSource, DecisionView, Decisions } from "./types.ts";

export type { Alternative, Breadcrumb, BreadcrumbSource } from "./types.ts";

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

export const SOURCES = ["asked", "discussed", "default", "plan"] as const satisfies readonly BreadcrumbSource[];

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
  return { projectDir, file: breadcrumbsFile(projectDir, await git.currentBranch(projectDir)), enabled: isEnabled(projectDir) };
}

/** The log of `branch` in a project; null is a detached HEAD. */
export function breadcrumbsFile(projectDir: string, branch: string | null): string {
  return path.join(projectDir, BREADCRUMBS_DIR, breadcrumbsName(branch ?? "detached") + ".jsonl");
}

function isEnabled(projectDir: string): boolean {
  return existsSync(path.join(projectDir, BREADCRUMBS_DIR));
}

/** A fixture without a project keeps its log next to the rounds. */
export const SNAPSHOT_FILE = "breadcrumbs.jsonl";

/**
 * The decision log a round shows: the log of the branch that was checked out
 * when the round was started (rounds from before breadcrumbs: the project's
 * current branch), rendered for the UI. A target without a project (the
 * fixtures) reads `breadcrumbs.jsonl` in the target directory instead.
 */
export async function loadDecisions(targetDir: string, round: string): Promise<Decisions> {
  const render = (entries: Breadcrumb[]) => entries.map(({ alternatives, ...e }): DecisionView => ({
    ...e,
    questionHtml: renderInline(e.question),
    answerHtml: renderInline(e.answer),
    ...(alternatives ? { alternatives: alternatives.map((a) => ({ ...a, optionHtml: renderInline(a.option), ...(a.note ? { noteHtml: renderInline(a.note) } : {}) })) } : {}),
    ...(e.reason ? { reasonHtml: renderMarkdown(e.reason) } : {}),
    ...(e.details ? { detailsHtml: renderMarkdown(e.details) } : {}),
  }));
  const projectDir = projectDirOf(targetDir);
  if (!projectDir) {
    const file = path.join(targetDir, SNAPSHOT_FILE);
    return { branch: null, logging: existsSync(file), entries: render(readBreadcrumbs(file)) };
  }
  const meta = readMetaSync(path.join(targetDir, round));
  const branch = meta.branch !== undefined ? meta.branch : await git.currentBranch(projectDir);
  return { branch, logging: isEnabled(projectDir), entries: render(readBreadcrumbs(breadcrumbsFile(projectDir, branch))) };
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
