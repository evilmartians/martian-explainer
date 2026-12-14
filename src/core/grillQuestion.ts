// The open questions of a grill (see core/grill.ts). Shared by the server, the
// CLI and the UI, so nothing here may touch Node APIs.

import type { QuestionStatus, QuestionSummary, Thread } from "./types.ts";

/**
 * Where a question stands. A question another answer made moot is irrelevant
 * whatever was said on it before; an answer outranks a skip. Answering a
 * question takes both marks off it (see `Comments.decide`).
 */
export function questionStatus(thread: Thread): QuestionStatus {
  if (thread.question?.irrelevant) return "irrelevant";
  if (thread.question?.answer) return "answered";
  return thread.question?.skipped ? "skipped" : "open";
}

/** The threads that are questions, in the order they were asked. */
export function questionsOf(threads: Thread[]): Thread[] {
  return threads.filter((t) => t.anchor.kind === "question");
}

/** A question as the agent is told of it. */
export function summarize(thread: Thread): QuestionSummary {
  const status = questionStatus(thread);
  return {
    id: thread.id,
    title: thread.anchor.kind === "question" ? thread.anchor.title : "",
    status,
    ...(thread.question?.answer && status === "answered" ? { answer: thread.question.answer } : {}),
    ...(thread.question?.irrelevant ? { reason: thread.question.irrelevant.reason } : {}),
    ...(thread.question?.context?.length ? { context: thread.question.context.map((c) => c.text) } : {}),
  };
}

/**
 * A question from its parts, as a line of notes gives them (`@question:
 * title | what is to be decided | option | option | Recommended: ...`): the
 * options become a list, the recommendation a paragraph after it.
 */
export function composeQuestion(parts: string[]): NewQuestion | null {
  const [title, about, ...rest] = parts.map((p) => p.trim());
  if (!title) return null;
  const recommended = /^\*{0,2}recommended\*{0,2}\s*:\s*\*{0,2}\s*/i;
  const options = rest.filter((p) => p && !recommended.test(p)).map((p) => `- ${p}`);
  const advice = rest.filter((p) => recommended.test(p)).map((p) => `**Recommended:** ${p.replace(recommended, "")}`);
  const description = [about, options.join("\n"), ...advice].filter(Boolean).join("\n\n");
  return description ? { title, description } : { title };
}

/**
 * What the agent recommends for a question: the paragraph of its description
 * that starts with `Recommended:`. It is what "Agree" notes as the answer.
 */
export function recommendationOf(description: string | undefined): string | undefined {
  const found = description?.match(/^\*{0,2}recommended\*{0,2}\s*:\s*\*{0,2}[ \t]*(.+(?:\n(?!\s*\n).+)*)/im)?.[1];
  return found?.replace(/\s*\n\s*/g, " ").trim() || undefined;
}

/** A question as it is asked: its title, and what there is to say about it. */
export interface NewQuestion {
  title: string;
  description?: string;
}

/**
 * A question as the agent writes it for `mex question`: `# <title>` on the
 * first line, the description (markdown) after it. Throws with what is wrong.
 */
export function parseQuestion(source: string): NewQuestion {
  const [first, ...rest] = source.trim().split("\n");
  const title = first.match(/^#\s+(.+)$/)?.[1].trim();
  if (!title) throw new Error("the first line must be `# <the question>`");
  const description = rest.join("\n").trim();
  return description ? { title, description } : { title };
}
