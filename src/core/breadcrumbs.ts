import type { Breadcrumb, BreadcrumbSource } from "./types.ts";

export type { Alternative, Breadcrumb, BreadcrumbSource } from "./types.ts";

/**
 * An entry of the decision log (see hosts/local/store/breadcrumbs.ts): what is a
 * valid one, and how the log of a branch is read.
 *
 * This module is bundled into the plugin as a standalone file: it must not
 * import anything that pulls in npm packages.
 */

export const SOURCES = ["asked", "discussed", "default", "plan"] as const satisfies readonly BreadcrumbSource[];

/** What a writer supplies; the rest is filled in by `appendBreadcrumb`. */
export type BreadcrumbInput = Omit<Breadcrumb, "id" | "time" | "head">;

/**
 * The file name for a branch, one-to-one so that no two branches share a log:
 * `[A-Za-z0-9._-]` stays, every other byte of the UTF-8 name becomes `%XX`
 * (`feat/api` -> `feat%2Fapi`, while `feat-api` stays `feat-api`).
 */
export function breadcrumbsName(branch: string): string {
  return [...new TextEncoder().encode(branch)]
    .map((byte) => (/[A-Za-z0-9._-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`))
    .join("");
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
 * The entries of a log, oldest first. Lines that are not a valid entry (a
 * write cut short, a hand edit, an older format) are skipped: one bad line
 * must not cost the reviewer the rest of the log.
 */
export function parseBreadcrumbs(log: string): Breadcrumb[] {
  return log.split("\n").flatMap((line) => {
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
