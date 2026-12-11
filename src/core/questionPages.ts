import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { MEDIA_URL, renderPageBody } from "./aspect.ts";
import { highlightFile } from "./highlight.ts";
import { QUESTIONS_DIR, isQuestionId, oneLine, parseQuestionFile } from "./question.ts";
import { listRounds, roundSource } from "./review.ts";
import { readThreadsFile } from "./threads.ts";
import type { CodeLine, DetailsBlock, DiffFile, DiffRef, QuestionPage, Thread, ThreadRef } from "./types.ts";

/** Inline code of rendered markdown: a code block's `<code>` is inside a `<pre>`, and a link's is left to its link. */
const INLINE_CODE = /(?<!<pre>|<a [^>]*>)<code>([^<\n]+)<\/code>/g;
/** What may be a file name, with the lines after it: it has an extension or a directory, and no spaces. */
const FILE_NAME = /^((?:[\w@.+\-[\]()]+\/)*[\w@.+\-[\]()]+\.\w+|(?:[\w@.+\-[\]()]+\/)+[\w@.+\-[\]()]+)(?::(\d+(?:-\d+)?))?$/;
const only = <T>(list: T[]): T | undefined => (list.length === 1 ? list[0] : undefined);

/** The largest file `@code` highlights as a whole; a longer one is shown without colours. */
const MAX_HIGHLIGHT_LINES = 20_000;

/** Renders the pages of a round and whatever else is to be shown as one (`drafts`: pages being written). */
export class QuestionRenderer {
  private targetDir: string;
  private round: string;
  private diff: DiffFile[];
  /** Highlighted files by path, for the life of this renderer (one load of the round's pages). */
  private files = new Map<string, Promise<string[] | null>>();
  private threads = new Map<string, Thread[]>();

  constructor(targetDir: string, round: string, diff: DiffFile[]) {
    this.targetDir = targetDir;
    this.round = round;
    this.diff = diff;
  }

  /** The written pages of the round, by number. */
  async saved(): Promise<QuestionPage[]> {
    const dir = path.join(this.targetDir, this.round, QUESTIONS_DIR);
    const names = existsSync(dir) ? (await readdir(dir)).filter((n) => n.endsWith(".md") && isQuestionId(n.slice(0, -3))).sort() : [];
    return Promise.all(
      names.map(async (name) => {
        const id = name.replace(/\.md$/, "");
        const file = parseQuestionFile(await readFile(path.join(dir, name), "utf8"));
        const question = file.question || file.title || id;
        return { id, title: file.title || oneLine(question), question, status: "done" as const, details: await this.body(id, file.body) };
      }),
    );
  }

  async body(id: string, body: string): Promise<DetailsBlock[]> {
    const thread = (ref: ThreadRef): Thread | null => {
      if (!this.threads.has(ref.round)) this.threads.set(ref.round, readThreadsFile(path.join(this.targetDir, ref.round)).threads);
      return this.threads.get(ref.round)!.find((t) => t.id === ref.id) ?? null;
    };
    const linkQuery = this.round === listRounds(this.targetDir).at(-1) ? "" : `?round=${this.round}`;
    const blocks = renderPageBody(id, body, this.diff, { thread, mediaUrl: `${MEDIA_URL}${this.round}/`, linkQuery });
    await Promise.all(blocks.map(async (b) => b.type === "code" && (b.lines = await this.code(b.ref))));
    // A short name (`OrderRow.tsx`) is of a file the page shows or the change touches, when only one ends so.
    const known = [...new Set([...this.diff.map((f) => f.path), ...blocks.flatMap((b) => ((b.type === "code" && b.lines) || (b.type === "diff" && b.file) ? [b.type === "diff" ? b.file!.path : b.ref.path] : []))])];
    const href = (file: string, lines?: string) => `/questions/${id}?${new URLSearchParams({ ...(linkQuery ? { round: this.round } : {}), file, ...(lines ? { lines } : {}) })}`;
    await Promise.all(blocks.map(async (b) => b.type === "html" && (b.html = await this.linkFiles(b.html, known, href))));
    return blocks;
  }

  /**
   * Every file name in the text, written as code (`src/a.ts`, `src/a.ts:12-40`, `a.ts`), becomes a link that
   * opens the file beside the page (see QuestionPage). Only names of files that exist: anything else stays as it is.
   */
  private async linkFiles(html: string, known: string[], href: (file: string, lines?: string) => string): Promise<string> {
    const spans = [...html.matchAll(INLINE_CODE)];
    const found = await Promise.all(
      spans.map(async (m) => {
        const name = m[1].match(FILE_NAME);
        if (!name) return null;
        const file = (await this.exists(name[1])) ? name[1] : only(known.filter((k) => k.endsWith(`/${name[1]}`)));
        return file ? { file, lines: name[2] } : null;
      }),
    );
    let i = 0;
    return html.replace(INLINE_CODE, (span) => {
      const f = found[i++];
      // `noscroll`: the router leaves the page where it is.
      return f ? `<a class="file-link" href="${href(f.file, f.lines).replace(/&/g, "&amp;")}" noscroll>${span}</a>` : span;
    });
  }

  private async exists(file: string): Promise<boolean> {
    const full = await this.resolve(file);
    return !!full && !!(await stat(full).catch(() => null))?.isFile();
  }

  /**
   * `file` in the reviewed project (the round's `source/` for a fixture); null when there is none
   * or it is outside the project, a link that leads out of it included.
   */
  private async resolve(file: string): Promise<string | null> {
    const source = roundSource(this.targetDir, this.round);
    if (!source) return null;
    const [root, full] = await Promise.all([realpath(source.dir), realpath(path.resolve(source.dir, file))].map((p) => p.catch(() => null)));
    return root && full?.startsWith(root + path.sep) ? full : null;
  }

  /** A file of the project as it is now, highlighted, a line each; null when there is none. */
  source(file: string): Promise<string[] | null> {
    return this.file(file);
  }

  /** The lines of `@code`: of the file as it is in the reviewed project (the round's `source/` for a fixture). Null when there is no such file or range. */
  private async code(ref: DiffRef): Promise<CodeLine[] | null> {
    const lines = await this.file(ref.path);
    if (!lines) return null;
    const from = Math.max(1, ref.from ?? 1);
    const to = Math.min(lines.length, ref.to ?? lines.length);
    if (from > to) return null;
    return lines.slice(from - 1, to).map((html, i) => ({ number: from + i, html }));
  }

  private file(file: string): Promise<string[] | null> {
    let lines = this.files.get(file);
    if (!lines) this.files.set(file, (lines = this.read(file)));
    return lines;
  }

  private async read(file: string): Promise<string[] | null> {
    const full = await this.resolve(file);
    if (!full) return null;
    const text = await readFile(full, "utf8").catch(() => null);
    if (text === null || text.includes("\0")) return null;
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    return highlightFile(lines.length > MAX_HIGHLIGHT_LINES ? "" : file, lines);
  }
}
