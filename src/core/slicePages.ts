import { readFile, readdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { MEDIA_URL, renderPageBody } from "./aspect.ts";
import { ProjectFiles } from "./projectFiles.ts";
import { PROPOSAL_FILE, SLICES_DIR, isSliceId, oneLine, parseSliceFile, type Proposal } from "./slice.ts";
import { listRounds } from "./review.ts";
import { readThreadsFile } from "./threads.ts";
import type { CodeLine, DetailsBlock, DiffFile, DiffRef, SlicePage, Thread, ThreadRef } from "./types.ts";

/** Inline code of rendered markdown: a code block's `<code>` is inside a `<pre>`, and a link's is left to its link. */
const INLINE_CODE = /(?<!<pre>|<a [^>]*>)<code>([^<\n]+)<\/code>/g;
/** What may be a file name, with the lines after it: it has an extension or a directory, and no spaces. */
const FILE_NAME = /^((?:[\w@.+\-[\]()]+\/)*[\w@.+\-[\]()]+\.\w+|(?:[\w@.+\-[\]()]+\/)+[\w@.+\-[\]()]+)(?::(\d+(?:-\d+)?))?$/;
const only = <T>(list: T[]): T | undefined => (list.length === 1 ? list[0] : undefined);

/** The slices the agent named for the round (`slices.json`, written by `mex slices`); none when it named none. */
export function readProposal(roundDir: string): Proposal {
  try {
    const { slices } = JSON.parse(readFileSync(path.join(roundDir, PROPOSAL_FILE), "utf8")) as Proposal;
    return { slices: Array.isArray(slices) ? slices.filter((s) => isSliceId(s?.id) && typeof s.title === "string" && typeof s.question === "string") : [] };
  } catch {
    return { slices: [] }; // no such file, or not one of ours
  }
}

/** A written page as its file has it: parsed, its `@code` not read and its file names not links yet. */
export type ParsedPage = Omit<SlicePage, "status" | "activity" | "error">;

/**
 * Renders the pages of a round and whatever else is to be shown as one (`body`: a page being written).
 * In two steps, so that the first can be kept: `parsed` is the page as its file has it, `shown` adds
 * what depends on the project as it is now, the lines of `@code` and which names are files.
 */
export class SliceRenderer {
  private targetDir: string;
  private round: string;
  private diff: DiffFile[];
  private files: ProjectFiles;
  private threads = new Map<string, Thread[]>();

  constructor(targetDir: string, round: string, diff: DiffFile[], files: ProjectFiles = new ProjectFiles(targetDir)) {
    this.targetDir = targetDir;
    this.round = round;
    this.diff = diff;
    this.files = files;
  }

  /** The written pages of the round, by number. */
  async saved(): Promise<SlicePage[]> {
    return Promise.all((await this.parsed()).map((page) => this.shown(page)));
  }

  async parsed(): Promise<ParsedPage[]> {
    const dir = path.join(this.targetDir, this.round, SLICES_DIR);
    const names = existsSync(dir) ? (await readdir(dir)).filter((n) => n.endsWith(".md") && isSliceId(n.slice(0, -3))).sort() : [];
    const proposed = readProposal(path.join(this.targetDir, this.round)).slices.map((p) => p.id);
    const pages = await Promise.all(
      names.map(async (name): Promise<ParsedPage | null> => {
        const id = name.replace(/\.md$/, "");
        // What cannot be read (removed meanwhile, a directory of that name) is not a page: the others still are.
        const source = await readFile(path.join(dir, name), "utf8").catch(() => null);
        if (source === null) return null;
        const file = parseSliceFile(source);
        const question = file.question || file.title || id;
        return { id, title: file.title || oneLine(question), question, refs: file.refs, proposed: proposed.includes(id), details: this.parse(id, file.body) };
      }),
    );
    return pages.filter((p) => p !== null);
  }

  async shown(page: ParsedPage): Promise<SlicePage> {
    return { ...page, status: "done", details: await this.fill(page.id, page.details) };
  }

  async body(id: string, body: string): Promise<DetailsBlock[]> {
    return this.fill(id, this.parse(id, body));
  }

  private linkQuery(): string {
    return this.round === listRounds(this.targetDir).at(-1) ? "" : `?round=${this.round}`;
  }

  private parse(id: string, body: string): DetailsBlock[] {
    const thread = (ref: ThreadRef): Thread | null => {
      if (!this.threads.has(ref.round)) this.threads.set(ref.round, readThreadsFile(path.join(this.targetDir, ref.round)).threads);
      return this.threads.get(ref.round)!.find((t) => t.id === ref.id) ?? null;
    };
    return renderPageBody(id, body, this.diff, { thread, mediaUrl: `${MEDIA_URL}${this.round}/`, linkQuery: this.linkQuery() });
  }

  /** New blocks: the parsed ones are kept as they are. */
  private async fill(id: string, parsed: DetailsBlock[]): Promise<DetailsBlock[]> {
    const blocks = await Promise.all(parsed.map(async (b) => (b.type === "code" ? { ...b, lines: await this.code(b.ref) } : b)));
    // A short name (`OrderRow.tsx`) is of a file the page shows or the change touches, when only one ends so.
    const known = [...new Set([...this.diff.map((f) => f.path), ...blocks.flatMap((b) => ((b.type === "code" && b.lines) || (b.type === "diff" && b.file) ? [b.type === "diff" ? b.file!.path : b.ref.path] : []))])];
    const href = (file: string, lines?: string) => `/slices/${id}?${new URLSearchParams({ ...(this.linkQuery() ? { round: this.round } : {}), file, ...(lines ? { lines } : {}) })}`;
    return Promise.all(blocks.map(async (b) => (b.type === "html" ? { ...b, html: await this.linkFiles(b.html, known, href) } : b)));
  }

  /**
   * Every file name in the text, written as code (`src/a.ts`, `src/a.ts:12-40`, `a.ts`), becomes a link that
   * opens the file beside the page (see SlicePage). Only names of files that exist: anything else stays as it is.
   */
  private async linkFiles(html: string, known: string[], href: (file: string, lines?: string) => string): Promise<string> {
    const spans = [...html.matchAll(INLINE_CODE)];
    const found = await Promise.all(
      spans.map(async (m) => {
        const name = m[1].match(FILE_NAME);
        if (!name) return null;
        const file = (await this.files.exists(this.round, name[1])) ? name[1] : only(known.filter((k) => k.endsWith(`/${name[1]}`)));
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

  /** The lines of `@code`: of the file as it is in the reviewed project. Null when there is no such file or range. */
  private async code(ref: DiffRef): Promise<CodeLine[] | null> {
    const lines = await this.files.lines(this.round, ref.path);
    if (!lines) return null;
    const from = Math.max(1, ref.from ?? 1);
    const to = Math.min(lines.length, ref.to ?? lines.length);
    if (from > to) return null;
    return lines.slice(from - 1, to).map((html, i) => ({ number: from + i, html }));
  }
}
