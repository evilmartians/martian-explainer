import { Marked, type MarkedExtension } from "marked";
import { parseDiffRef, resolveDiffRef } from "./diff.ts";
import { parseThreadRef } from "./threads.ts";
import type { Aspect, DetailsBlock, DiffFile, Thread, ThreadRef } from "./types.ts";

/** Screenshots and recordings the agent saved next to the review (see MVP.md, "Review directory"). */
export const MEDIA_DIR = "media";
/** Where the server serves `MEDIA_DIR`; a round's own media are under `MEDIA_URL + "<round>/"`. */
export const MEDIA_URL = "/api/media/";
const VIDEO = /\.(mp4|webm|mov)$/i;

function media(mediaUrl: string): MarkedExtension {
  return {
    gfm: true,
    renderer: {
      // `![caption](media/x.png)` points into the review directory: rewrite it to
      // the server URL, and render video files as a player instead of an <img>.
      image({ href, title, text }) {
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
function aspectMarked(aspectId: string, mediaUrl: string, query: string): Marked {
  const seen = new Map<string, number>();
  return new Marked(media(mediaUrl), {
    renderer: {
      heading({ tokens, depth, text }) {
        const base = slugify(text) || "section";
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        const id = n === 1 ? base : `${base}-${n}`;
        return `<h${depth} id="${escapeHtml(id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
    },
    walkTokens(token) {
      if (token.type === "link" && token.href.startsWith("#")) token.href = `/aspects/${aspectId}${query}${token.href}`;
    },
  });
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
 * `thread` looks up a thread of an earlier round for `@thread`; `mediaUrl` is
 * where the round's `media/` is served; `linkQuery` is kept in `#section` links.
 */
export function parseAspect(
  id: string,
  source: string,
  diff: DiffFile[],
  opts: { thread?: (ref: ThreadRef) => Thread | null; mediaUrl?: string; linkQuery?: string } = {},
): Aspect {
  const { question, summary, details } = aspectParts(source);
  const md = aspectMarked(id, opts.mediaUrl ?? MEDIA_URL, opts.linkQuery ?? "");
  return {
    id,
    question: question || id,
    summaryHtml: render(md, summary),
    details: renderDetails(md, details, diff, opts.thread ?? (() => null)),
  };
}

/** The raw markdown parts of an aspect file. */
export function aspectParts(source: string): { question: string; summary: string; details: string } {
  const { question, body } = splitHeading(source);
  return { question, ...splitSummary(body) };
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

function splitHeading(source: string): { question: string; body: string } {
  const lines = source.split("\n");
  const idx = lines.findIndex((l) => l.trim() !== "");
  if (idx >= 0 && /^#\s+/.test(lines[idx])) {
    return { question: lines[idx].replace(/^#\s+/, "").trim(), body: lines.slice(idx + 1).join("\n") };
  }
  return { question: "", body: source };
}

function splitSummary(body: string): { summary: string; details: string } {
  const lines = body.split("\n");
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) inFence = !inFence;
    if (!inFence && /^\s*---+\s*$/.test(lines[i]) && lines[i - 1]?.trim() === "") {
      return { summary: lines.slice(0, i).join("\n"), details: lines.slice(i + 1).join("\n") };
    }
  }
  return { summary: body, details: "" };
}

function renderDetails(md: Marked, details: string, diff: DiffFile[], thread: (ref: ThreadRef) => Thread | null): DetailsBlock[] {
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

const plain = new Marked(media(MEDIA_URL));

/** Markdown outside aspects (comments). */
export function renderMarkdown(text: string): string {
  return render(plain, text);
}

/** Inline markdown (code spans, emphasis, links) of a one-line text, without a wrapping paragraph. */
export function renderInline(text: string): string {
  return plain.parseInline(text, { async: false }) as string;
}

function render(md: Marked, text: string): string {
  return md.parse(text, { async: false }) as string;
}
