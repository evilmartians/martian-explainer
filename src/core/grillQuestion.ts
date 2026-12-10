// The open questions of a grill (see core/grill.ts). Shared by the server, the
// CLI and the UI, so nothing here may touch Node APIs.

import type { QuestionStatus, Thread } from "./types.ts";

/** Where a question stands: an answer outranks a skip, so answering a skipped question reopens it. */
export function questionStatus(thread: Thread): QuestionStatus {
  if (thread.question?.answer) return "answered";
  return thread.question?.skipped ? "skipped" : "open";
}

/** The threads that are questions, in the order they were asked. */
export function questionsOf(threads: Thread[]): Thread[] {
  return threads.filter((t) => t.anchor.kind === "question");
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
