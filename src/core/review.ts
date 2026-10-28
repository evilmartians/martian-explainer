import { readFile, readdir, writeFile, mkdir, rm, copyFile, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { parseDiff } from "./diff.ts";
import { highlightDiff } from "./highlight.ts";
import { MEDIA_DIR, parseAspect } from "./aspect.ts";
import { readSource } from "./source.ts";
import type { Review } from "./types.ts";

/**
 * A review directory (see MVP.md, "Review directory"):
 *
 *   review.json   {subject, createdAt}
 *   diff.patch    raw unified diff
 *   aspects.md    the prompt file used for this run
 *   aspects/NN-slug.md
 *   media/        screenshots and videos the aspects reference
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
  const projectDir = projectDirOf(dir);
  if (projectDir) {
    for (const file of diff) {
      const lines = await readSource(projectDir, file);
      if (lines) file.lineCount = lines.length;
    }
  }

  const aspectsDir = path.join(dir, "aspects");
  const names = existsSync(aspectsDir) ? (await readdir(aspectsDir)).filter((n) => n.endsWith(".md")).sort() : [];
  const aspects = await Promise.all(
    names.map(async (name) => parseAspect(name.replace(/\.md$/, ""), await readFile(path.join(aspectsDir, name), "utf8"), diff)),
  );
  const pending = aspectSpecs(await readOptional(path.join(dir, "aspects.md")))
    .filter((spec) => !names.includes(spec.file))
    .map((spec) => spec.question);
  return { subject: meta.subject, createdAt: meta.createdAt, aspects, pending, diff };
}

/** The reviewed project for a review directory at its standard place, `<project>/.mex/review`. */
export function projectDirOf(dir: string): string | null {
  const resolved = path.resolve(dir);
  return resolved.endsWith(path.sep + path.normalize(REVIEW_DIR)) ? path.resolve(resolved, "..", "..") : null;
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
  /** Keep the existing diff.patch and subject; only refresh aspects.md. */
  reuse: boolean;
  /** With `reuse`: remove all generated aspects instead of keeping them for overwrite. */
  clear?: boolean;
}

/**
 * Creates (or resets) the review directory. Returns its path and the aspects
 * to generate. With `reuse`, the stored diff and subject are kept, and so are
 * the generated aspects (the agent overwrites the ones it regenerates), except
 * files whose names are no longer produced by the current `aspects.md`, and
 * the media they reference. `clear` removes media together with the aspects.
 */
export async function startReview(opts: StartOptions): Promise<{ dir: string; aspects: AspectSpec[] }> {
  const dir = path.join(opts.projectDir, REVIEW_DIR);
  const aspectsDir = path.join(dir, "aspects");
  const mediaDir = path.join(dir, MEDIA_DIR);
  if (opts.reuse && !existsSync(path.join(dir, "diff.patch"))) {
    throw new Error(`Nothing to reuse: ${dir}/diff.patch does not exist`);
  }
  const aspects = aspectSpecs(await readFile(opts.aspectsFile, "utf8"));

  if (!opts.reuse || opts.clear) {
    await rm(aspectsDir, { recursive: true, force: true });
    await rm(mediaDir, { recursive: true, force: true });
  }
  await mkdir(aspectsDir, { recursive: true });
  await mkdir(mediaDir, { recursive: true });
  for (const name of await readdir(aspectsDir)) {
    if (!aspects.some((a) => a.file === name)) await rm(path.join(aspectsDir, name), { force: true });
  }
  await excludeFromGit(opts.projectDir);
  if (!opts.reuse) {
    await writeFile(path.join(dir, "diff.patch"), opts.patch ?? "");
    const meta: ReviewMeta = { subject: opts.subject, createdAt: new Date().toISOString() };
    await writeFile(path.join(dir, "review.json"), JSON.stringify(meta, null, 2) + "\n");
  }
  await copyFile(opts.aspectsFile, path.join(dir, "aspects.md"));
  return { dir, aspects };
}

/**
 * Adds `.mex/review/` to the repository's `info/exclude` so it never shows up
 * in the project's own diff. Resolved through git because `.git` is a file in
 * worktrees. Silently does nothing outside a git repository.
 */
async function excludeFromGit(projectDir: string): Promise<void> {
  let exclude: string;
  try {
    const { stdout } = await promisify(execFile)("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: projectDir });
    exclude = path.resolve(projectDir, stdout.trim());
  } catch {
    return;
  }
  const current = existsSync(exclude) ? await readFile(exclude, "utf8") : "";
  const entry = `${REVIEW_DIR}/`;
  if (current.split("\n").some((l) => l.trim() === entry || l.trim() === ".mex/")) return;
  await mkdir(path.dirname(exclude), { recursive: true });
  await appendFile(exclude, (current.endsWith("\n") || current === "" ? "" : "\n") + entry + "\n");
}
