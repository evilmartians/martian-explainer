/**
 * Question pages: the reviewer asks something with the header's "+", and a
 * headless session of the agent answers it with a page of its own (see
 * server/explainer.ts; questionPages.ts renders them). A written page is a file of the round,
 * `questions/<id>.md`:
 *
 *   # A title of a few words
 *
 *   > The question as it was asked
 *
 *   the answer: markdown with `@diff path[:from-to]` (the change), `@code
 *   path[:from-to]` (the code as it is now), mermaid diagrams, `media/` images
 *
 * Like an aspect, it can be edited by hand and the browser updates.
 */
export const QUESTIONS_DIR = "questions";

/** Ids start with `q`, an aspect's with its number: a comment's `aspect` tells which of the two it is on. */
export const isQuestionId = (id: string) => /^q\d+(-|$)/.test(id);

export function questionId(n: number, question: string): string {
  const words = question.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = "";
  for (const w of words) {
    if (slug && slug.length + 1 + w.length > 40) break;
    // a first word longer than that is cut: the id is a file name
    slug += (slug ? "-" : "") + w.slice(0, 40);
  }
  return `q${String(n).padStart(2, "0")}${slug ? `-${slug}` : ""}`;
}

/** The number in `q07-…`; 0 for anything else. */
export const questionNumber = (id: string) => Number(id.match(/^q(\d+)/)?.[1] ?? 0);

export interface QuestionFile {
  /** Empty when the file has no `#` heading. */
  title: string;
  /** Empty when no quote follows the heading. */
  question: string;
  body: string;
}

export function formatQuestionFile(file: QuestionFile): string {
  const quote = file.question
    .trim()
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
  return `# ${file.title.trim() || oneLine(file.question)}\n\n${quote}\n\n${file.body.trim()}\n`;
}

export function parseQuestionFile(source: string): QuestionFile {
  const lines = source.split("\n");
  let i = lines.findIndex((l) => l.trim() !== "");
  let title = "";
  if (i >= 0 && /^#\s+/.test(lines[i])) title = lines[i++].replace(/^#\s+/, "").trim();
  else i = Math.max(i, 0);
  while (i < lines.length && lines[i].trim() === "") i++;
  const quote: string[] = [];
  while (i < lines.length && /^>/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ""));
  return { title, question: quote.join("\n").trim(), body: lines.slice(i).join("\n").trim() };
}

/**
 * What the agent's reply is as a page: its first `# ` line is the title, the
 * rest the body. `partial` is a reply still being written: an unfinished last
 * line is left out, and so is a code block that is not closed yet (half a
 * diagram is not a diagram), so what is shown only ever grows.
 */
export function replyParts(reply: string, partial = false): { title: string; body: string } {
  let text = reply;
  if (partial) {
    text = text.slice(0, text.lastIndexOf("\n") + 1);
    const lines = text.split("\n");
    let open = -1;
    lines.forEach((l, n) => {
      if (/^\s*(```|~~~)/.test(l)) open = open < 0 ? n : -1;
    });
    if (open >= 0) text = lines.slice(0, open).join("\n");
  }
  const { title, question, body } = parseQuestionFile(text);
  // A reply has no quoted question: a quote right under the title is the answer's own.
  return { title, body: question ? `${question.split("\n").map((l) => `> ${l}`).join("\n")}\n\n${body}` : body };
}

export const oneLine = (s: string) => s.trim().replace(/\s+/g, " ");
