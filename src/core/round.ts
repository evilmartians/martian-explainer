import { aspectParts, checkAspect, isSkipped } from "./aspect.ts";
import { SLICES_DIR } from "./slice.ts";
import { formatThreads } from "./threads.ts";
import type { RoundInfo, Thread } from "./types.ts";

/** What a round is, apart from its diff and its texts. */
export interface ReviewMeta {
  subject: string;
  createdAt: string;
  kind?: RoundInfo["kind"];
  since?: string;
  /** Merge base and snapshot commits; absent when the diff came on stdin. */
  base?: string;
  head?: string;
  rebased?: RoundInfo["rebased"];
  /** Rounds from before `rebased` only. */
  baseMoved?: boolean;
  diffOnly?: RoundInfo["diffOnly"];
  /** A grill of an idea, not a review of a change (see core/grill). */
  grill?: RoundInfo["grill"];
  /** The branch the change was made on, whose decision log goes with the round (null: none; absent: a round from before). */
  branch?: string | null;
}

/** The round as the pages show it, from what was saved of it. */
export function roundInfoOf(id: string, meta: ReviewMeta): RoundInfo {
  return { id, kind: meta.kind ?? "full", since: meta.since, subject: meta.subject, createdAt: meta.createdAt, rebased: meta.rebased, baseMoved: meta.baseMoved, diffOnly: meta.diffOnly, grill: meta.grill };
}

/** The aspects declared in an `aspects.md` prompt file, in order. */
export interface AspectSpec {
  /** File name the agent must write, e.g. `01-explain-on-high-level.md`. */
  file: string;
  question: string;
}

export function aspectSpecs(aspectsMd: string): AspectSpec[] {
  const questions = aspectsMd
    .split("\n")
    .filter((l) => /^##\s+/.test(l))
    .map((l) => l.replace(/^##\s+/, "").trim());
  return questions.map((question, i) => ({
    file: `${String(i + 1).padStart(2, "0")}-${slugify(question)}.md`,
    question,
  }));
}

/**
 * The aspect a text is for, `name` being its number or its file's name, and
 * the text as it is to be saved. Throws with what is wrong, for whoever wrote
 * it, when the text breaks the format (`checkAspect`), so the page never shows
 * a malformed aspect that could have been fixed.
 */
export function acceptAspect(specs: AspectSpec[], round: string, name: string, source: string): { file: string; text: string } {
  const wanted = name.replace(/\.md$/, "");
  const spec = /^\d+$/.test(wanted) ? specs[Number(wanted) - 1] : specs.find((s) => s.file === `${wanted}.md`);
  if (!spec) throw new Error(`round ${round} has no aspect ${name}; its aspects are:\n${specs.map((s) => `  ${s.file}`).join("\n")}`);
  if (!source.trim()) throw new Error("the text is empty");
  const problems = checkAspect(source);
  if (problems.length > 0) throw new Error(`${spec.file} was not saved. Fix this and run the command again:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  return { file: spec.file, text: source.endsWith("\n") ? source : source + "\n" };
}

/** Lower-case words joined by `-`, cut at a word boundary at about 40 characters. */
export function slugify(s: string): string {
  const words = s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = "";
  for (const w of words) {
    if (slug && slug.length + 1 + w.length > 40) break;
    slug += (slug ? "-" : "") + w;
  }
  return slug;
}

/** The name of the target a round is started for: what its review is kept under, and its address. */
export function reviewTarget(opts: { target?: string; subject: string }): string {
  return slugify(opts.target ?? opts.subject) || "review";
}

/**
 * Conflict markers that a diff from `git.rebasedTree` removes name their two
 * sides by commit id, followed by `:path` when the file was renamed on one
 * side; `labels` gives the names to show instead of the ids.
 */
export function relabelConflicts(patch: string, labels: Record<string, string>): string {
  return patch.replace(/^(-(?:<{7,}|>{7,}) )([0-9a-f]{40,64})(?=(?::.*)?\r?$)/gm, (line, marker, commit) => (labels[commit] ? marker + labels[commit] : line));
}

/** What an incremental round tells the agent of the one it builds on (`previous.md`): what the reviewer saw and said there. */
export function formatPreviousRound(previous: { info: RoundInfo; aspects: string[]; hasSlices: boolean; threads: Thread[]; note?: string }): string {
  const { info, aspects, hasSlices, threads, note } = previous;
  const { id } = info;
  const kind = info.kind === "incremental" ? `changes since round ${info.since}` : "whole change";
  const summaries = aspects
    .filter((source) => !isSkipped(source))
    .map((source) => {
      const { question, summary } = aspectParts(source);
      return `### ${question}\n\n${summary.trim()}\n`;
    });
  return [
    `# Round ${id} (${kind}): ${info.subject}`,
    "",
    `The diff of that round is \`../${id}/diff.patch\`, its aspects are in \`../${id}/aspects/\`.` +
      (info.kind === "incremental" ? ` The whole change as of that round is \`../${id}/full.patch\`: a comment may be on a line of it that the round's own diff does not have.` : "") +
      (hasSlices ? ` The slices (pages about one part of the change each, or written for the reviewer's own questions) are in \`../${id}/${SLICES_DIR}/\`.` : ""),
    "",
    "## Discussion",
    "",
    formatThreads(id, threads, note),
    "## Summaries of its aspects",
    "",
    summaries.join("\n") || "None were written.\n",
  ].join("\n");
}
