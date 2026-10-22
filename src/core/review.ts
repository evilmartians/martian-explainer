import { readFile, readdir, writeFile, mkdir, rm, copyFile, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { parseDiff } from "./diff.ts";
import { highlightDiff } from "./highlight.ts";
import { parseAspect } from "./aspect.ts";
import type { Review } from "./types.ts";

/**
 * A review directory (see MVP.md, "Review directory"):
 *
 *   review.json   {subject, createdAt}
 *   diff.patch    raw unified diff
 *   aspects.md    the prompt file used for this run
 *   aspects/NN-slug.md
 */

export const REVIEW_DIR = ".mex/review";

export interface ReviewMeta {
  subject: string;
  createdAt: string;
}

export async function loadReview(dir: string): Promise<Review> {
  const meta = await readMeta(dir);
  const patch = await readOptional(path.join(dir, "diff.patch"));
  const diff = parseDiff(patch);
  await highlightDiff(diff);

  const aspectsDir = path.join(dir, "aspects");
  const names = existsSync(aspectsDir) ? (await readdir(aspectsDir)).filter((n) => n.endsWith(".md")).sort() : [];
  const aspects = await Promise.all(
    names.map(async (name) => parseAspect(name.replace(/\.md$/, ""), await readFile(path.join(aspectsDir, name), "utf8"), diff)),
  );
  return { subject: meta.subject, createdAt: meta.createdAt, aspects, diff };
}

async function readMeta(dir: string): Promise<ReviewMeta> {
  const text = await readOptional(path.join(dir, "review.json"));
  if (!text) return { subject: path.basename(dir), createdAt: "" };
  return JSON.parse(text);
}

async function readOptional(file: string): Promise<string> {
  return existsSync(file) ? readFile(file, "utf8") : "";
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

/** Lower-case words joined by `-`, cut at a word boundary at about 40 characters. */
function slugify(s: string): string {
  const words = s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = "";
  for (const w of words) {
    if (slug && slug.length + 1 + w.length > 40) break;
    slug += (slug ? "-" : "") + w;
  }
  return slug;
}

export interface StartOptions {
  /** Project root; the review directory is created under it. */
  projectDir: string;
  subject: string;
  /** Raw diff; ignored when `reuse` is set. */
  patch?: string;
  /** Path of the prompt file to copy in. */
  aspectsFile: string;
  /** Keep the existing diff.patch, only refresh aspects.md and clear aspects/. */
  reuse: boolean;
}

/** Creates (or resets) the review directory. Returns its path and the aspects to generate. */
export async function startReview(opts: StartOptions): Promise<{ dir: string; aspects: AspectSpec[] }> {
  const dir = path.join(opts.projectDir, REVIEW_DIR);
  await mkdir(path.join(dir, "aspects"), { recursive: true });
  await excludeFromGit(opts.projectDir);

  if (opts.reuse) {
    if (!existsSync(path.join(dir, "diff.patch"))) throw new Error(`Nothing to reuse: ${dir}/diff.patch does not exist`);
    await rm(path.join(dir, "aspects"), { recursive: true, force: true });
    await mkdir(path.join(dir, "aspects"), { recursive: true });
  } else {
    await rm(path.join(dir, "aspects"), { recursive: true, force: true });
    await mkdir(path.join(dir, "aspects"), { recursive: true });
    await writeFile(path.join(dir, "diff.patch"), opts.patch ?? "");
    const meta: ReviewMeta = { subject: opts.subject, createdAt: new Date().toISOString() };
    await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
  }
  await copyFile(opts.aspectsFile, path.join(dir, "aspects.md"));
  const aspects = aspectSpecs(await readFile(opts.aspectsFile, "utf8"));
  return { dir, aspects };
}

/** Adds `.mex/review/` to `.git/info/exclude` so it never shows up in the project's own diff. */
async function excludeFromGit(projectDir: string): Promise<void> {
  const infoDir = path.join(projectDir, ".git", "info");
  if (!existsSync(path.join(projectDir, ".git"))) return;
  const exclude = path.join(infoDir, "exclude");
  const current = existsSync(exclude) ? await readFile(exclude, "utf8") : "";
  const entry = `${REVIEW_DIR}/`;
  if (current.split("\n").some((l) => l.trim() === entry || l.trim() === ".mex/")) return;
  await mkdir(infoDir, { recursive: true });
  await appendFile(exclude, (current.endsWith("\n") || current === "" ? "" : "\n") + entry + "\n");
}
