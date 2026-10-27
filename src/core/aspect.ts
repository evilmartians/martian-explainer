import { marked } from "marked";
import { parseDiffRef, resolveDiffRef } from "./diff.ts";
import type { Aspect, DetailsBlock, DiffFile } from "./types.ts";

marked.use({ gfm: true });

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
