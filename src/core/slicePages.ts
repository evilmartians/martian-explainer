import { renderPageBody } from "./aspect.ts";
import { oneLine, parseSliceFile } from "./slice.ts";
import { mediaUrl, pagesUrl } from "./urls.ts";
import type { CodeLine, DetailsBlock, DiffFile, DiffRef, SlicePage, Thread, ThreadRef } from "./types.ts";

/** Inline code of rendered markdown: a code block's `<code>` is inside a `<pre>`, and a link's is left to its link. */
const INLINE_CODE = /(?<!<pre>|<a [^>]*>)<code>([^<\n]+)<\/code>/g;
/** What may be a file name, with the lines after it: it has an extension or a directory, and no spaces. */
const FILE_NAME = /^((?:[\w@.+\-[\]()]+\/)*[\w@.+\-[\]()]+\.\w+|(?:[\w@.+\-[\]()]+\/)+[\w@.+\-[\]()]+)(?::(\d+(?:-\d+)?))?$/;
const only = <T>(list: T[]): T | undefined => (list.length === 1 ? list[0] : undefined);

/** A written page as its file has it: parsed, its `@code` not read and its file names not links yet. */
export type ParsedPage = Omit<SlicePage, "status" | "activity" | "error">;

/** The reviewed code as it is now, for what a page shows of it. */
export interface CodeFiles {
  /** Whether `file` (a path from the project root) is a file that may be shown. */
  exists(round: string, file: string): Promise<boolean>;
  /** The file highlighted, a line each; null when there is no such file to show or it is not text. */
  lines(round: string, file: string): Promise<string[] | null>;
}

/** What the pages of a round are rendered with. */
export interface PageContext {
  /** The review, as its addresses have it. */
  review: string;
  round: string;
  /** The links on a page of a past round keep it; the latest round has no `?round` in its addresses. */
  latest: boolean;
  diff: DiffFile[];
  files: CodeFiles;
  thread: (ref: ThreadRef) => Thread | null;
}

/**
 * Renders the pages of a round and whatever else is to be shown as one (`body`: a page being written).
 * In two steps, so that the first can be kept: `parsed` is the page as its file has it, `shown` adds
 * what depends on the project as it is now, the lines of `@code` and which names are files.
 */
export class SliceRenderer {
  private in: PageContext;

  constructor(context: PageContext) {
    this.in = context;
  }

  parsed(id: string, source: string, proposed: boolean): ParsedPage {
    const file = parseSliceFile(source);
    const question = file.question || file.title || id;
    return { id, title: file.title || oneLine(question), question, refs: file.refs, proposed, details: this.parse(id, file.body) };
  }

  async shown(page: ParsedPage): Promise<SlicePage> {
    return { ...page, status: "done", details: await this.fill(page.id, page.details) };
  }

  async body(id: string, body: string): Promise<DetailsBlock[]> {
    return this.fill(id, this.parse(id, body));
  }

  private linkQuery(): string {
    return this.in.latest ? "" : `?round=${this.in.round}`;
  }

  private parse(id: string, body: string): DetailsBlock[] {
    return renderPageBody(id, body, this.in.diff, { thread: this.in.thread, mediaUrl: mediaUrl(this.in.review, this.in.round), pagesUrl: pagesUrl(this.in.review), linkQuery: this.linkQuery() });
  }

  /** New blocks: the parsed ones are kept as they are. */
  private async fill(id: string, parsed: DetailsBlock[]): Promise<DetailsBlock[]> {
    const blocks = await Promise.all(parsed.map(async (b) => (b.type === "code" ? { ...b, lines: await this.code(b.ref) } : b)));
    // A short name (`OrderRow.tsx`) is of a file the page shows or the change touches, when only one ends so.
    const known = [...new Set([...this.in.diff.map((f) => f.path), ...blocks.flatMap((b) => ((b.type === "code" && b.lines) || (b.type === "diff" && b.file) ? [b.type === "diff" ? b.file!.path : b.ref.path] : []))])];
    const href = (file: string, lines?: string) => `${pagesUrl(this.in.review)}/slices/${id}?${new URLSearchParams({ ...(this.linkQuery() ? { round: this.in.round } : {}), file, ...(lines ? { lines } : {}) })}`;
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
        const file = (await this.in.files.exists(this.in.round, name[1])) ? name[1] : only(known.filter((k) => k.endsWith(`/${name[1]}`)));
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
    const lines = await this.in.files.lines(this.in.round, ref.path);
    if (!lines) return null;
    const from = Math.max(1, ref.from ?? 1);
    const to = Math.min(lines.length, ref.to ?? lines.length);
    if (from > to) return null;
    return lines.slice(from - 1, to).map((html, i) => ({ number: from + i, html }));
  }
}
