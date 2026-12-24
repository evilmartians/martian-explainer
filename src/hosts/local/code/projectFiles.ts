import { readFile, realpath, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { git } from "../../../engine/git/git.ts";
import { highlightFile } from "../../../core/highlight.ts";
import { roundSource } from "../store/rounds.ts";

/** The largest file highlighted as a whole; a longer one is shown without colours. */
const MAX_HIGHLIGHT_LINES = 20_000;
/** The largest file shown at all: a bundle or a dump of megabytes is not read as code. */
const MAX_BYTES = 2 * 1024 * 1024;
/** How long git's answer about a file is kept: the ignore rules may change during a review. */
const IGNORED_FOR_MS = 30_000;
/** How many git processes ask about files at once. */
const GIT_PROCESSES = 8;

/**
 * The files of the reviewed project as they are now, for what shows code the
 * change does not touch: the `@code` of a slice's page and the file beside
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
  private repositories = new Map<string, Promise<boolean>>();
  private gits = new Limiter(GIT_PROCESSES);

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
    if (entry?.stamp !== found.stamp) {
      const mine = (entry = { stamp: found.stamp, lines: read(found.full, file) });
      this.files.set(found.full, mine);
      // A file that could not be read is tried again the next time: it may be readable by then.
      void mine.lines
        .then((lines) => lines === null, () => true)
        .then((failed) => failed && this.files.get(found.full) === mine && this.files.delete(found.full));
    }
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

  /**
   * Whether git ignores the file, or could not say: only its "no" shows a file. Asked in the repository
   * the file is in, which for a file of a submodule is the submodule (the project's own would not answer).
   */
  private isIgnored(root: string, full: string): Promise<boolean> {
    const kept = this.ignored.get(full);
    if (kept && Date.now() - kept.at < IGNORED_FOR_MS) return kept.answer;
    const answer = this.gits.run(async () => {
      const repo = repositoryOf(root, full);
      try {
        // No repository around the file: is the project in one at all? Without one there are no ignore rules.
        if (!repo && !(await this.inRepository(root))) return false;
        await git(repo ?? root, ["check-ignore", "-q", "--", full]);
        return true;
      } catch (err) {
        // 1: not ignored. Anything else (git could not be started) may pass in a moment: not kept.
        if ((err as { code?: unknown }).code === 1) return false;
        this.ignored.delete(full);
        return true;
      }
    });
    this.ignored.set(full, { at: Date.now(), answer });
    return answer;
  }

  /** Whether the project is inside a repository. Fails when git could not say, and asks again the next time. */
  private inRepository(root: string): Promise<boolean> {
    let answer = this.repositories.get(root);
    if (!answer) {
      answer = git(root, ["rev-parse", "--is-inside-work-tree"], { LC_ALL: "C" }).then(
        (out) => out.trim() === "true",
        (err) => {
          // git's own "no": any other failure (git could not be started, a repository it refuses) is not one.
          if (/not a git repository/i.test(String((err as { stderr?: unknown }).stderr))) return false;
          this.repositories.delete(root);
          throw err;
        },
      );
      this.repositories.set(root, answer);
    }
    return answer;
  }
}

/** The nearest directory from the file's up to `root` that is a repository's working tree (has a `.git`). */
function repositoryOf(root: string, full: string): string | null {
  for (let dir = path.dirname(full); dir.startsWith(root); dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    if (dir === root) break;
  }
  return null;
}

/** Runs at most `limit` tasks at a time: a page names many files, and each is a git process. */
class Limiter {
  private limit: number;
  private running = 0;
  private waiting: Array<() => void> = [];

  constructor(limit: number) {
    this.limit = limit;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      return await task();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }
}

async function read(full: string, name: string): Promise<string[] | null> {
  const text = await readFile(full, "utf8").catch(() => null);
  if (text === null || text.includes("\0")) return null;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  // A file the highlighter fails on is still shown, without colours.
  return highlightFile(lines.length > MAX_HIGHLIGHT_LINES ? "" : name, lines).catch(() => highlightFile("", lines));
}
