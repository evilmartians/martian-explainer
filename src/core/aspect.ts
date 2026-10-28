import { marked } from "marked";
import { parseDiffRef, resolveDiffRef } from "./diff.ts";
import type { Aspect, DetailsBlock, DiffFile } from "./types.ts";

/** Screenshots and recordings the agent saved next to the review (see MVP.md, "Review directory"). */
export const MEDIA_DIR = "media";
/** Where the server serves `MEDIA_DIR`. */
export const MEDIA_URL = "/api/media/";
const VIDEO = /\.(mp4|webm|mov)$/i;

marked.use({
  gfm: true,
  renderer: {
    // `![caption](media/x.png)` points into the review directory: rewrite it to
    // the server URL, and render video files as a player instead of an <img>.
    image({ href, title, text }) {
      const local = href.startsWith(`${MEDIA_DIR}/`);
      const src = local ? MEDIA_URL + href.slice(MEDIA_DIR.length + 1) : href;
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
});

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Parses one aspect file (see MVP.md, "Aspect file format"):
 *
 *   # Question
 *   summary paragraphs
 *   ---
 *   details, with `@diff path[:from-to]` lines
 */
export function parseAspect(id: string, source: string, diff: DiffFile[]): Aspect {
  const { question, body } = splitHeading(source);
  const { summary, details } = splitSummary(body);
  return {
    id,
    question: question || id,
    summaryHtml: renderMarkdown(summary),
    details: renderDetails(details, diff),
  };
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

function renderDetails(details: string, diff: DiffFile[]): DetailsBlock[] {
  const blocks: DetailsBlock[] = [];
  let prose: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = prose.join("\n");
    if (text.trim() !== "") blocks.push({ type: "html", html: renderMarkdown(text) });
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
    prose.push(line);
  }
  flush();
  return blocks;
}

export function renderMarkdown(text: string): string {
  return marked.parse(text, { async: false }) as string;
}
