import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { git } from "./git.ts";
import { highlightFile } from "./highlight.ts";
import { roundSource } from "./review.ts";

/** The largest file highlighted as a whole; a longer one is shown without colours. */
const MAX_HIGHLIGHT_LINES = 20_000;
/** The largest file shown at all: a bundle or a dump of megabytes is not read as code. */
const MAX_BYTES = 2 * 1024 * 1024;
/** How long git's answer about a file is kept: the ignore rules may change during a review. */
const IGNORED_FOR_MS = 30_000;

/**
 * The files of the reviewed project as they are now, for what shows code the
 * change does not touch: the `@code` of a question page and the file beside
 * it. (The changed files, as the round's diff left them, are `source.ts`'s.)
 *
 * Only the project's own files: nothing outside it, a link that leads out of
 * it included, nothing of `.git`, and nothing git ignores, which is where the
 * secrets and the build output of a project are; when git cannot be asked, the
 * file is not shown. Nor is a file of more than 2 MB. A fixture's round reads from
 * its `source/` snapshot, all of it.
 *
 * A file is highlighted once and again when it has changed, so the pages can
 * be rendered as often as they are asked for and still show the file as it is.
 */
export class ProjectFiles {
  private targetDir: string;
  private files = new Map<string, { stamp: string; lines: Promise<string[] | null> }>();
  private ignored = new Map<string, { at: number; answer: Promise<boolean> }>();

  constructor(targetDir: string) {
    this.targetDir = targetDir;
  }

  /** Whether `file` (a path from the project root) is a file that may be shown. */
  async exists(round: string, file: string): Promise<boolean> {
    return !!(await this.find(round, file));
  }

  /** The file highlighted, a line each; null when there is no such file to show or it is not text. */
  async lines(round: string, file: string): Promise<string[] | null> {
    const found = await this.find(round, file);
    if (!found) return null;
    let entry = this.files.get(found.full);
    if (entry?.stamp !== found.stamp) this.files.set(found.full, (entry = { stamp: found.stamp, lines: read(found.full, file) }));
    return entry.lines;
  }

  private async find(round: string, file: string): Promise<{ full: string; stamp: string } | null> {
    const source = roundSource(this.targetDir, round);
    if (!source || !file) return null;
    const [root, full] = await Promise.all([realpath(source.dir), realpath(path.resolve(source.dir, file))].map((p) => p.catch(() => null)));
    if (!root || !full?.startsWith(root + path.sep)) return null;
    const stats = await stat(full).catch(() => null);
    if (!stats?.isFile() || stats.size > MAX_BYTES) return null;
    const snapshot = source.dir === path.resolve(this.targetDir, round, "source");
    if (!snapshot && (path.relative(root, full).split(path.sep).includes(".git") || (await this.isIgnored(root, full)))) return null;
    return { full, stamp: `${stats.mtimeMs}:${stats.size}` };
  }

  /** Whether git ignores the file, or could not say: only its "no" shows a file. */
  private isIgnored(root: string, full: string): Promise<boolean> {
    const kept = this.ignored.get(full);
    if (kept && Date.now() - kept.at < IGNORED_FOR_MS) return kept.answer;
    const answer = git(root, ["check-ignore", "-q", "--", full]).then(
      () => true,
      (err: { code?: unknown; stderr?: string }) => {
        // 1: not ignored. A project that is not a repository has no ignore rules.
        if (err.code === 1 || /not a git repository/i.test(err.stderr ?? "")) return false;
        // Anything else (git could not be started, a path it will not look at) may pass in a moment: not kept.
        this.ignored.delete(full);
        return true;
      },
    );
    this.ignored.set(full, { at: Date.now(), answer });
    return answer;
  }
}

async function read(full: string, name: string): Promise<string[] | null> {
  const text = await readFile(full, "utf8").catch(() => null);
  if (text === null || text.includes("\0")) return null;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return highlightFile(lines.length > MAX_HIGHLIGHT_LINES ? "" : name, lines);
}
