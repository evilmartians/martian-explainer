import path from "node:path";
import * as git from "./git.ts";
import { renderInline, renderMarkdown } from "./aspect.ts";
import { breadcrumbsFile, readBreadcrumbs } from "./breadcrumbs.ts";
import { projectDirOf, readMetaSync } from "./review.ts";
import type { Breadcrumb, DecisionView, Decisions } from "./types.ts";

/** A fixture without a project keeps its log next to the rounds. */
export const SNAPSHOT_FILE = "breadcrumbs.jsonl";

/**
 * The decision log a round shows on the Decisions page: the log of the branch
 * the round reviews, as `mex start` recorded it (null: no branch, e.g. a PR
 * that is not checked out; rounds from before breadcrumbs: the project's
 * current branch), rendered for the UI. A target
 * without a project (the fixtures) reads `breadcrumbs.jsonl` in the target
 * directory instead.
 */
export async function loadDecisions(targetDir: string, round: string): Promise<Decisions> {
  const projectDir = projectDirOf(targetDir);
  if (!projectDir) return { branch: null, entries: render(readBreadcrumbs(path.join(targetDir, SNAPSHOT_FILE))) };
  const meta = readMetaSync(path.join(targetDir, round));
  const branch = meta.branch !== undefined ? meta.branch : await git.currentBranch(projectDir);
  return { branch, entries: branch === null ? [] : render(readBreadcrumbs(breadcrumbsFile(projectDir, branch))) };
}

function render(entries: Breadcrumb[]): DecisionView[] {
  return entries.map(({ alternatives, ...e }) => ({
    ...e,
    questionHtml: renderInline(e.question),
    answerHtml: renderInline(e.answer),
    ...(alternatives ? { alternatives: alternatives.map((a) => ({ ...a, optionHtml: renderInline(a.option), ...(a.note ? { noteHtml: renderInline(a.note) } : {}) })) } : {}),
    ...(e.reason ? { reasonHtml: renderMarkdown(e.reason) } : {}),
    ...(e.details ? { detailsHtml: renderMarkdown(e.details) } : {}),
  }));
}
