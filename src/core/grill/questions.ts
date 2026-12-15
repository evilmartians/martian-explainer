// The open questions of a grill (see start.ts). Shared by the server, the
// CLI and the UI, so nothing here may touch Node APIs.

import type { Thread } from "../types.ts";
import type { GrillCommentInfo, GrillStatus, GrillSummary, GrillThread } from "./types.ts";

/**
 * Where a question stands. A question another answer made moot is irrelevant
 * whatever was said on it before; an answer outranks "No decision". Answering
 * a question takes both marks off it (see `GrillComments.decide`).
 */
export function grillStatus(thread: Thread): GrillStatus {
  if (thread.grill?.irrelevant) return "irrelevant";
  if (thread.grill?.answer) return "answered";
  return thread.grill?.skipped ? "skipped" : "open";
}

/** The threads that are questions, in the order they were asked. */
export function grillQuestions(threads: Thread[]): GrillThread[] {
  return threads.filter((t): t is GrillThread => t.anchor.kind === "grill" && !!t.grill);
}

/** A question as the agent is told of it. */
export function summarize(thread: GrillThread): GrillSummary {
  const status = grillStatus(thread);
  return {
    id: thread.id,
    title: thread.anchor.title,
    status,
    ...(thread.grill.answer && status === "answered" ? { answer: thread.grill.answer } : {}),
    ...(thread.grill.irrelevant ? { reason: thread.grill.irrelevant.reason } : {}),
    ...(thread.grill.context?.length ? { context: thread.grill.context.map((c) => c.text) } : {}),
  };
}

/** What a comment on a question tells the one who answers it: the question and the others, as they are in `threads`. Nothing for a thread that is no question. */
export function commentInfo(threads: Thread[], threadId: number): GrillCommentInfo {
  const questions = grillQuestions(threads);
  const question = questions.find((t) => t.id === threadId);
  if (!question) return {};
  const { id: _id, title: _title, ...told } = summarize(question);
  return {
    question: { description: question.grill.description, ...told },
    others: questions.filter((t) => t !== question).map(summarize),
  };
}

/** A question as it is asked: its title, and what there is to say about it. */
export interface NewGrillQuestion {
  title: string;
  description?: string;
}

/**
 * A question from its parts, as a line of notes gives them (`@question:
 * title | what is to be decided | option | option | Recommended: ...`): the
 * options become a list, the recommendation a paragraph after it.
 */
export function composeQuestion(parts: string[]): NewGrillQuestion | null {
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

/**
 * A question as the agent writes it for `mex question`: `# <title>` on the
 * first line, the description (markdown) after it. Throws with what is wrong.
 */
export function parseQuestion(source: string): NewGrillQuestion {
  const [first, ...rest] = source.trim().split("\n");
  const title = first.match(/^#\s+(.+)$/)?.[1].trim();
  if (!title) throw new Error("the first line must be `# <the question>`");
  const description = rest.join("\n").trim();
  return description ? { title, description } : { title };
}

/** A grill as text, for `mex threads`: every question with what was said on it and where it ended up, and the user's note. */
export function formatGrill(round: string, threads: Thread[], note?: string): string {
  const list = grillQuestions(threads)
    .map((t) => {
      const status = grillStatus(t);
      const outcome =
        status === "answered"
          ? `**answer:** ${t.grill.answer}`
          : status === "irrelevant"
            ? `_(no longer relevant: ${t.grill.irrelevant!.reason})_`
            : status === "skipped"
              ? "_(no decision: the user left it undecided)_"
              : "_(left open)_";
      const notes = (t.grill.context ?? []).map((c) => `\n_(note: ${c.text})_\n`).join("");
      const described = (t.grill.description ? `\n${t.grill.description}\n` : "") + notes;
      const messages = t.messages.map((m) => `**${m.author}:** ${m.text}`).join("\n\n");
      return `### Question ${round}/${t.id} · ${t.anchor.title}\n${described}${messages ? `\n${messages}\n` : ""}\n${outcome}\n`;
    })
    .join("\n");
  return note ? `### The user's note\n\n${note}\n\n${list}` : list;
}
