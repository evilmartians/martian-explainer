import { readFile, readdir, rm } from "node:fs/promises";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import path from "node:path";
import { placesOf } from "../../../core/anchor.ts";
import { isSkipped, parseAspect } from "../../../core/aspect.ts";
import { parseDiff } from "../../../core/diff.ts";
import { highlightDiff } from "../../../core/highlight.ts";
import { acceptAspect, aspectSpecs, roundInfoOf, type ReviewMeta } from "../../../core/round.ts";
import type { DiffFile, Review, RoundInfo, Thread, ThreadRef } from "../../../core/types.ts";
import { mediaUrl, pagesUrl } from "../../../core/urls.ts";
import { REVIEWS_DIR } from "../../../engine/git/git.ts";
import { readSource } from "../code/source.ts";
import { saveWhole } from "./save.ts";
import { readThreadsFile } from "./threads.ts";

/**
 * Reviews live in `.mex/reviews/<target>/` (see MVP.md, "Review directory"),
 * one directory per round:
 *
 *   <target>/server.json     its server (see server/serverInfo.ts), with server.log and server.lock
 *   <target>/state.json      what the server keeps of it besides the rounds (see reviewState.ts)
 *   <target>/NN/review.json  {subject, createdAt, kind, since?, base?, head?, rebased?, baseMoved?}
 *   <target>/NN/diff.patch   what this round reviews
 *   <target>/NN/full.patch   incremental rounds: the whole change
 *   <target>/NN/previous.md  incremental rounds: the previous round's discussion, for the agent
 *   <target>/NN/aspects.md   the prompt file used for this round (a diff-only round has none)
 *   <target>/NN/aspects/NN-slug.md
 *   <target>/NN/slices/sNN-slug.md  the slices of the round (see core/slice.ts)
 *   <target>/NN/slices.json  the slices the agent named (see proposal.ts)
 *   <target>/NN/media/       screenshots and videos the aspects reference
 *   <target>/NN/blobs/       optional: the diff's images by blob id, used instead of the
 *                            project's git objects (see `readBlob`)
 *   <target>/NN/threads.json comment threads
 *   <target>/NN/source/      optional: the changed files as of this round, used instead
 *                            of the reviewed project (the fixtures have no project)
 *
 * `.mex/reviews/current` names the target started last: the other `mex`
 * commands work on it when they are not given one.
 */

const CURRENT_FILE = "current";

/** Forgets all of a target but the files of its server, which is what does it. */
export async function clearTarget(targetDir: string): Promise<void> {
  const names = existsSync(targetDir) ? await readdir(targetDir) : [];
  for (const name of names) if (!/^server\./.test(name)) await rm(path.join(targetDir, name), { recursive: true, force: true });
}

/** Takes away what a server left of a target that was never started, and its directory when nothing else is in it. */
export function removeServerFiles(targetDir: string) {
  try {
    for (const name of readdirSync(targetDir)) if (/^server\.(json|log)$/.test(name)) rmSync(path.join(targetDir, name), { force: true });
    rmdirSync(targetDir);
  } catch {
    // something else is there, or the log is still held open (Windows)
  }
}

/** Round directories of a target, oldest first. */
export function listRounds(targetDir: string): string[] {
  if (!existsSync(targetDir)) return [];
  return readdirSync(targetDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => Number(a) - Number(b));
}

export function roundInfo(targetDir: string, id: string): RoundInfo {
  return roundInfoOf(id, readMetaSync(path.join(targetDir, id)));
}

/**
 * What a target is: a review, or a grill (see grill.ts). It is one or
 * the other for good, so any round tells: the latest whose `review.json`
 * can be read (a round being made, or a damaged one, has none). Null when no
 * round can be read: nothing is there yet, or all of it is damaged, and
 * `--fresh` may start it over as either.
 */
export function targetKind(targetDir: string): "review" | "grill" | null {
  for (const round of listRounds(targetDir).reverse()) {
    if (!existsSync(path.join(targetDir, round, "review.json"))) continue;
    try {
      return readMetaSync(path.join(targetDir, round)).grill ? "grill" : "review";
    } catch {
      // unreadable: an earlier round may tell
    }
  }
  return null;
}

/** The target directory `mex start` last worked on, or null. */
export function currentTarget(projectDir: string): string | null {
  const file = path.join(projectDir, REVIEWS_DIR, CURRENT_FILE);
  if (!existsSync(file)) return null;
  const dir = path.join(projectDir, REVIEWS_DIR, readFileSync(file, "utf8").trim());
  return existsSync(dir) ? dir : null;
}

/** How many new versions of files are read at once when loading a review. */
const SOURCE_READS = 8;

/**
 * A loaded round: the review, and the lines of the new versions of its
 * files found while loading it (read to set `lineCount`), by path, for the
 * round's diff and, when loaded, its whole change. They are not part of the
 * `Review`, which has only the diff's own lines.
 */
export interface LoadedRound {
  review: Review;
  newVersions: { diff: Map<string, string[]>; fullDiff: Map<string, string[]> };
}

/** Runs `fn` over `items`, at most `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export async function loadReview(targetDir: string, round: string, opts: { full?: boolean } = {}): Promise<Review> {
  return (await loadRound(targetDir, round, opts)).review;
}

export async function loadRound(targetDir: string, round: string, opts: { full?: boolean } = {}): Promise<LoadedRound> {
  const dir = path.join(targetDir, round);
  const meta = readMetaSync(dir);
  const source = roundSource(targetDir, round);
  const newVersions: LoadedRound["newVersions"] = { diff: new Map(), fullDiff: new Map() };
  const load = async (file: string, versions: Map<string, string[]>): Promise<DiffFile[]> => {
    const diff = parseDiff(await readOptional(path.join(dir, file)));
    // The new versions are read while the diff is highlighted (a `git show` each).
    const read = source
      ? eachLimited(diff, SOURCE_READS, async (f) => {
          const lines = await readSource(source.dir, f, source.head);
          if (!lines) return;
          f.lineCount = lines.length;
          versions.set(f.path, lines);
        })
      : null;
    await Promise.all([highlightDiff(diff), read]);
    return diff;
  };
  const diff = await load("diff.patch", newVersions.diff);
  const incremental = meta.kind === "incremental";
  const fullDiff = opts.full && incremental ? await load("full.patch", newVersions.fullDiff) : undefined;
  const fullFiles = !incremental ? undefined : (fullDiff ?? parseDiff(await readOptional(path.join(dir, "full.patch")))).map(placesOf);

  const threads = new Map<string, Thread[]>();
  const thread = (ref: ThreadRef): Thread | null => {
    if (!threads.has(ref.round)) threads.set(ref.round, readThreadsFile(path.join(targetDir, ref.round)).threads);
    return threads.get(ref.round)!.find((t) => t.id === ref.id) ?? null;
  };
  const sources = await readAspects(dir);
  // Links on a past round keep it; the latest round has no `?round` in its URLs.
  const linkQuery = round === listRounds(targetDir).at(-1) ? "" : `?round=${round}`;
  const name = path.basename(path.resolve(targetDir));
  const aspects = sources
    .filter(({ source }) => !isSkipped(source))
    .map(({ file, source }) => parseAspect(file.replace(/\.md$/, ""), source, diff, { thread, mediaUrl: mediaUrl(name, round), pagesUrl: pagesUrl(name), linkQuery }));
  const specs = aspectSpecs(await readOptional(path.join(dir, "aspects.md")));
  const pending = specs
    .filter((spec) => !sources.some((s) => s.file === spec.file))
    .map((spec) => spec.question);
  const rounds = listRounds(targetDir).map((id) => roundInfo(targetDir, id));
  const review: Review = {
    subject: meta.subject,
    createdAt: meta.createdAt,
    round: rounds.find((r) => r.id === round) ?? roundInfo(targetDir, round),
    rounds,
    aspects,
    pending,
    declared: specs.length,
    diff,
    fullFiles,
    fullDiff,
  };
  return { review, newVersions };
}

/** The reviewed project for a target directory at its standard place, `<project>/.mex/reviews/<target>`. */
export function projectDirOf(targetDir: string): string | null {
  const parent = path.dirname(path.resolve(targetDir));
  return parent.endsWith(path.sep + path.normalize(REVIEWS_DIR)) ? path.resolve(parent, "..", "..") : null;
}

/**
 * Where the full versions of a round's changed files are read from: the
 * round's own `source/` snapshot if it has one, else the reviewed project and
 * the commit the round's diff ends at (if it was taken from git).
 */
export function roundSource(targetDir: string, round: string): { dir: string; head?: string } | null {
  const snapshot = path.resolve(targetDir, round, "source");
  if (existsSync(snapshot)) return { dir: snapshot };
  const projectDir = projectDirOf(targetDir);
  return projectDir ? { dir: projectDir, head: readMetaSync(path.join(targetDir, round)).head } : null;
}

export function readMetaSync(dir: string): ReviewMeta {
  const file = path.join(dir, "review.json");
  if (!existsSync(file)) return { subject: path.basename(dir), createdAt: "" };
  return JSON.parse(readFileSync(file, "utf8"));
}

export async function readOptional(file: string): Promise<string> {
  return existsSync(file) ? readFile(file, "utf8") : "";
}

/** The aspects a round has been given so far, as their files have them, in order. */
export async function readAspects(roundDir: string): Promise<Array<{ file: string; source: string }>> {
  const dir = path.join(roundDir, "aspects");
  const names = existsSync(dir) ? (await readdir(dir)).filter((n) => n.endsWith(".md")).sort() : [];
  return Promise.all(names.map(async (file) => ({ file, source: await readFile(path.join(dir, file), "utf8") })));
}

/** Saves an aspect of the round (see `acceptAspect`, which may refuse it) and returns its file. */
export function saveAspect(targetDir: string, round: string, name: string, source: string): string {
  const roundDir = path.join(targetDir, round);
  const prompt = path.join(roundDir, "aspects.md");
  const { file: fileName, text } = acceptAspect(existsSync(prompt) ? aspectSpecs(readFileSync(prompt, "utf8")) : [], round, name, source);
  const file = path.join(roundDir, "aspects", fileName);
  mkdirSync(path.dirname(file), { recursive: true });
  saveWhole(file, text);
  return file;
}

/** Makes `name` the target the commands work on when they are given none. */
export function writeCurrent(projectDir: string, name: string) {
  mkdirSync(path.join(projectDir, REVIEWS_DIR), { recursive: true });
  saveWhole(path.join(projectDir, REVIEWS_DIR, CURRENT_FILE), name + "\n");
}
