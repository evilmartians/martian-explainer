import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { git } from "./git.ts";
import { highlightFile } from "./highlight.ts";
import { roundSource } from "./review.ts";

/** The largest file highlighted as a whole; a longer one is shown without colours. */
const MAX_HIGHLIGHT_LINES = 20_000;

/**
 * The files of the reviewed project as they are now, for what shows code the
 * change does not touch: the `@code` of a question page and the file beside
 * it. (The changed files, as the round's diff left them, are `source.ts`'s.)
 *
 * Only the project's own files: nothing outside it, a link that leads out of
 * it included, nothing of `.git`, and nothing git ignores, which is where the
 * secrets and the build output of a project are. A fixture's round reads from
 * its `source/` snapshot, all of it.
 *
 * A file is highlighted once and again when it has changed, so the pages can
 * be rendered as often as they are asked for and still show the file as it is.
 */
export class ProjectFiles {
  private targetDir: string;
  private files = new Map<string, { stamp: string; lines: Promise<string[] | null> }>();
  private ignored = new Map<string, Promise<boolean>>();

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
    if (!stats?.isFile()) return null;
    const snapshot = source.dir === path.resolve(this.targetDir, round, "source");
    if (!snapshot && (path.relative(root, full).split(path.sep).includes(".git") || (await this.isIgnored(root, full)))) return null;
    return { full, stamp: `${stats.mtimeMs}:${stats.size}` };
  }

  /** Asked of git once a file: the answer changes only with the project's ignore rules. */
  private isIgnored(root: string, full: string): Promise<boolean> {
    let answer = this.ignored.get(full);
    if (!answer) {
      // Exits with 1 for a file that is not ignored, and with 128 where there is no repository.
      answer = git(root, ["check-ignore", "-q", "--", full]).then(
        () => true,
        () => false,
      );
      this.ignored.set(full, answer);
    }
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
