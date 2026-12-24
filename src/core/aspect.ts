import { Marked, type MarkedExtension, type Token, type Tokens } from "marked";
import { parseDiffRef, resolveDiffRef } from "./diff.ts";
import { parseThreadRef } from "./threads.ts";
import type { Aspect, DetailsBlock, DiffFile, Thread, ThreadRef } from "./types.ts";

/** Screenshots and recordings the agent saved next to the review (see MVP.md, "Review directory"). */
export const MEDIA_DIR = "media";
/** Without an address for the media, a reference stays as it is written. */
const AS_WRITTEN = `${MEDIA_DIR}/`;
const VIDEO = /\.(mp4|webm|mov)$/i;

/**
 * Whether a link or an image may have this address: http, https, mail, or one within the page's own site.
 * An `&` before the path could be an entity that the browser turns into the `:` of a scheme.
 */
function safeUrl(href: string): boolean {
  return /^(https?|mailto):/i.test(href) || !/[:&]/.test(href.split(/[/?#]/, 1)[0]);
}

/**
 * What all markdown has in common, whoever wrote it. The text is not trusted: a pull request, a comment or
 * the agent's words may carry HTML meant to run on the page. So HTML in it is never taken for HTML (the
 * tokenizer leaves it to be text, which is escaped), but for a line break and for comments, which are dropped.
 */
function media(mediaUrl: string): MarkedExtension {
  return {
    gfm: true,
    tokenizer: {
      html: () => undefined,
      tag(src) {
        const m = src.match(/^<br *\/?>/i) ?? src.match(/^<!--[^]*?-->/);
        return m ? { type: "html", raw: m[0], text: m[0].startsWith("<!") ? "" : "<br>", block: false, inLink: false, inRawBlock: false } : undefined;
      },
    },
    renderer: {
      link({ href, tokens }) {
        return safeUrl(href) ? false : this.parser.parseInline(tokens);
      },
      // `![caption](media/x.png)` points into the review directory: rewrite it to
      // the server URL, and render video files as a player instead of an <img>.
      image({ href, title, text }) {
        if (!safeUrl(href)) return escapeHtml(text);
        const local = href.startsWith(`${MEDIA_DIR}/`);
        const src = local ? mediaUrl + href.slice(MEDIA_DIR.length + 1) : href;
        const alt = escapeHtml(text);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        if (VIDEO.test(href)) {
          return `<video class="media" src="${escapeHtml(src)}" controls preload="metadata"${titleAttr} aria-label="${alt}"></video>`;
        }
        const img = `<img class="media" src="${escapeHtml(src)}" alt="${alt}"${titleAttr}>`;
        // A click opens the full-size image; screenshots are often wider than the column.
        return local ? `<a href="${escapeHtml(src)}" target="_blank" rel="noreferrer">${img}</a>` : img;
      },
    },
  };
}

/**
 * Markdown for one aspect: headings get ids (`## Hardcoded placeholder` ->
 * `id="hardcoded-placeholder"`, repeats get `-2`, `-3`...), and `#id` links
 * point at the aspect page (with `query`, e.g. `?round=01` on a past round),
 * so a summary can link into the details from the main page too.
 */
function aspectMarked(aspectId: string, mediaUrl: string, query: string, part: { summary: boolean }, linkBase: string): Marked {
  const seen = new Map<string, number>();
  /** The links into this aspect's own sections, written `#section`; `walkTokens` rewrites their address. */
  const sections = new WeakSet<Token>();
  return new Marked(media(mediaUrl), {
    renderer: {
      heading({ tokens, depth, text }) {
        const base = slugify(text) || "section";
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        const id = n === 1 ? base : `${base}-${n}`;
        return `<h${depth} id="${escapeHtml(id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      // A ```mermaid block is a diagram: the UI draws it from this source (ui/diagrams.ts), and a
      // source it cannot draw stays readable as code. Only in aspects: a comment is rendered again
      // with every word of an answer being written. Not part of the text a comment can quote.
      code({ text, lang }) {
        if (lang?.trim() !== "mermaid") return false;
        return `<div class="diagram" data-unquoted><pre><code>${escapeHtml(text)}</code></pre></div>\n`;
      },
      // An item of a summary list, `- [Title](#section): what it costs` with an optional
      // `Likely: why` paragraph: the title gets a line of its own and the likelihood a mark.
      // Only in the summary and only for a link to a section of this aspect: a list in the
      // details, or one of links elsewhere, is an ordinary list.
      // The text stays as written (the `: ` is only hidden), so a quote across it is still found.
      listitem(item) {
        const [first, ...rest] = item.tokens;
        const [link, after, ...more] = inlineOf(first);
        if (!part.summary || item.task || !link || !sections.has(link) || after?.type !== "text" || !SEP.test(after.raw)) return false;
        const sep = after.raw.match(SEP)![0];
        const title = `<span class="item-title">${this.parser.parseInline([link])}</span>${hidden(sep)}`;
        let html = `<p>${title}<span class="item-text">${this.parser.parseInline([cut(after, sep.length), ...more])}</span></p>\n`;
        for (const block of rest) {
          const [head, ...tail] = inlineOf(block);
          const m = head?.type === "text" ? head.raw.match(LIKELIHOOD) : null;
          if (!m) {
            html += this.parser.parse([block], true);
            continue;
          }
          const mark = `<span class="likelihood likelihood-${m[1].toLowerCase()}">${m[1]}</span>${hidden(m[2])}`;
          html += `<p class="item-likelihood">${mark}${this.parser.parseInline([cut(head, m[0].length), ...tail])}</p>\n`;
        }
        return `<li class="item">${html}</li>\n`;
      },
    },
    walkTokens(token) {
      if (token.type !== "link" || !token.href.startsWith("#")) return;
      sections.add(token);
      token.href = `${linkBase}${aspectId}${query}${token.href}`;
    },
  });
}

const SEP = /^:\s+/;
const LIKELIHOOD = /^(Likely|Possible|Unlikely)(:\s+)/;

/** The separator after an item's title or likelihood: in the text, not on the page. */
const hidden = (sep: string) => `<span class="item-sep">${sep}</span>`;

/** The inline tokens of a paragraph of a list item (a `text` block there, a `paragraph` after a nested block). */
function inlineOf(block: Token | undefined): Token[] {
  return block && (block.type === "paragraph" || block.type === "text") ? ((block as Tokens.Paragraph).tokens ?? []) : [];
}

/** A text token without its first `n` characters. */
function cut<T extends Token>(token: T, n: number): T {
  return { ...token, raw: token.raw.slice(n), text: (token as Tokens.Text).text.slice(n) };
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Parses one aspect file (see MVP.md, "Aspect file format"):
 *
 *   # Question
 *   summary paragraphs
 *   ---
 *   details, with `@diff path[:from-to]` and `@thread NN/id` lines
 *
 * A file that breaks the format (see `checkAspect`) is still rendered, but with
 * its `problems` and no summary, so its text never lands on the main page.
 *
 * `thread` looks up a thread of an earlier round for `@thread`; `mediaUrl` is
 * where the round's `media/` is served, `pagesUrl` what the addresses of the
 * review's pages start with; `linkQuery` is kept in `#section` links.
 */
export function parseAspect(
  id: string,
  source: string,
  diff: DiffFile[],
  opts: { thread?: (ref: ThreadRef) => Thread | null; mediaUrl?: string; pagesUrl?: string; linkQuery?: string } = {},
): Aspect {
  const { question, body } = splitHeading(source);
  const { summary, details, separator } = splitSummary(body);
  const problems = checkAspect(source);
  const part = { summary: true };
  const md = aspectMarked(id, opts.mediaUrl ?? AS_WRITTEN, opts.linkQuery ?? "", part, `${opts.pagesUrl ?? ""}/aspects/`);
  const summaryHtml = separator ? render(md, summary) : "";
  part.summary = false;
  const aspect: Aspect = {
    id,
    question: question || id,
    // Without a separator there is no telling where the summary ends: all of it is details.
    summaryHtml,
    details: renderDetails(md, separator ? details : body, diff, opts.thread ?? (() => null)),
  };
  if (problems.length > 0) aspect.problems = problems;
  return aspect;
}

/** The raw markdown parts of an aspect file; without a `---` line it is all summary. */
export function aspectParts(source: string): { question: string; summary: string; details: string } {
  const { question, body } = splitHeading(source);
  const { summary, details } = splitSummary(body);
  return { question, summary, details };
}

/**
 * An aspect file with nothing but its `#` heading: the agent wrote it to say the
 * aspect has nothing to show for this change. It counts as written (not
 * pending) but is not shown.
 */
export function isSkipped(source: string): boolean {
  const { summary, details } = aspectParts(source);
  return summary.trim() === "" && details.trim() === "";
}

/**
 * What keeps an aspect file from being shown as its author meant, as messages
 * for whoever fixes it; empty when the file is fine. The rules are the file
 * format's, the same for every aspect: the `# question` line first, then
 * either nothing (the aspect has nothing to show) or a summary, a `---` line
 * and the details (which may be empty).
 */
export function checkAspect(source: string): string[] {
  const problems: string[] = [];
  const { question, body, bodyLine } = splitHeading(source);
  if (!question) problems.push('The first line must be the "# <question>" heading.');
  const { summary, details, separator, underline } = splitSummary(body);
  if (summary.trim() === "" && details.trim() === "") return problems; // nothing to show, as `isSkipped`
  if (!separator && underline !== undefined) {
    problems.push(
      `Line ${bodyLine + underline + 1}: "---" right under a line of text underlines it as a heading and does not separate ` +
        "the summary from the details. Put an empty line before it.",
    );
  } else if (!separator) {
    problems.push(
      'There is no "---" line between the summary and the details, so the main page cannot tell where the summary ends. ' +
        'Put a line with "---", with empty lines around it, right after the summary (even when there are no details). ' +
        'An aspect with nothing to show is the "# <question>" line alone.',
    );
  } else if (summary.trim() === "") {
    problems.push('The summary before the "---" line is empty; it is what the main page shows. Write it there.');
  }
  return problems;
}

/** `bodyLine` is the 0-based line of `source` where `body` starts. */
function splitHeading(source: string): { question: string; body: string; bodyLine: number } {
  const lines = source.split("\n");
  const idx = lines.findIndex((l) => l.trim() !== "");
  if (idx >= 0 && /^#\s+/.test(lines[idx])) {
    return { question: lines[idx].replace(/^#\s+/, "").trim(), body: lines.slice(idx + 1).join("\n"), bodyLine: idx + 1 };
  }
  return { question: "", body: source, bodyLine: 0 };
}

/**
 * Splits at the first `---` line outside code that starts a paragraph (an empty
 * line or the heading above it); Markdown reads a `---` right under text as a
 * heading underline instead, and the first one of those is `underline`.
 */
function splitSummary(body: string): { summary: string; details: string; separator: boolean; underline?: number } {
  const lines = body.split("\n");
  let inFence = false;
  let underline: number | undefined;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) inFence = !inFence;
    if (inFence || !/^\s*---+\s*$/.test(lines[i])) continue;
    if (i === 0 || lines[i - 1].trim() === "") {
      return { summary: lines.slice(0, i).join("\n"), details: lines.slice(i + 1).join("\n"), separator: true };
    }
    underline ??= i;
  }
  return { summary: body, details: "", separator: false, underline };
}

/**
 * The text of a slice's page (see core/slice.ts): the details of an aspect
 * without its summary, under `/slices/<id>`. It also takes `@code
 * path[:from-to]` lines, code as it is now; their `lines` are left for the
 * caller to read.
 */
export function renderPageBody(
  id: string,
  body: string,
  diff: DiffFile[],
  opts: { thread?: (ref: ThreadRef) => Thread | null; mediaUrl?: string; pagesUrl?: string; linkQuery?: string } = {},
): DetailsBlock[] {
  const md = aspectMarked(id, opts.mediaUrl ?? AS_WRITTEN, opts.linkQuery ?? "", { summary: false }, `${opts.pagesUrl ?? ""}/slices/`);
  return renderDetails(md, body, diff, opts.thread ?? (() => null), true);
}

function renderDetails(md: Marked, details: string, diff: DiffFile[], thread: (ref: ThreadRef) => Thread | null, code = false): DetailsBlock[] {
  const blocks: DetailsBlock[] = [];
  let prose: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = prose.join("\n");
    if (text.trim() !== "") blocks.push({ type: "html", html: render(md, text) });
    prose = [];
  };
  for (const line of details.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && line.match(/^@diff\s+(.+?)\s*$/);
    if (m) {
      const ref = parseDiffRef(m[1]);
      if (ref) {
        flush();
        blocks.push({ type: "diff", ref, file: resolveDiffRef(diff, ref) });
        continue;
      }
    }
    const c = code && !inFence && line.match(/^@code\s+(.+?)\s*$/);
    const cref = c && parseDiffRef(c[1]);
    if (cref) {
      flush();
      blocks.push({ type: "code", ref: cref, lines: null });
      continue;
    }
    const t = !inFence && line.match(/^@thread\s+(.+?)\s*$/);
    const tref = t && parseThreadRef(t[1]);
    if (tref) {
      flush();
      blocks.push({ type: "thread", ref: tref, thread: thread(tref) });
      continue;
    }
    prose.push(line);
  }
  flush();
  return blocks;
}

/** The markdown of everything outside aspects, with what a caller adds to it. */
export function markdown(...extensions: MarkedExtension[]): Marked {
  return new Marked(media(AS_WRITTEN), ...extensions);
}

const plain = markdown();

/** Markdown outside aspects (comments); `mediaUrl` is where the round's `media/` is served. */
export function renderMarkdown(text: string, mediaUrl?: string): string {
  return render(mediaUrl ? new Marked(media(mediaUrl)) : plain, text);
}

/** Inline markdown (code spans, emphasis, links) of a one-line text, without a wrapping paragraph. */
export function renderInline(text: string): string {
  return plain.parseInline(text, { async: false }) as string;
}

function render(md: Marked, text: string): string {
  return md.parse(text, { async: false }) as string;
}
