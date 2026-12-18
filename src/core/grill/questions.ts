// The open questions of a grill (see start.ts). Shared by the server, the
// CLI and the UI, so nothing here may touch Node APIs.

import type { Thread } from "../types.ts";
import type { GrillCommentInfo, GrillStatus, GrillSummary, GrillThread } from "./types.ts";

/**
 * Where a question stands. A question another answer made moot is irrelevant
 * whatever was said on it before; an answer outranks `skipped`. Answering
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
    ...(thread.grill.complexity && status === "answered" ? { complexity: `${thread.grill.complexity.level}: ${thread.grill.complexity.text}` } : {}),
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
 * options become a list, the recommendation a paragraph after it. An option
 * may start with a marker (see `takeMarker`), which also says which one is
 * recommended; the paragraph is for a question without options.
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

export type ComplexityLevel = "low" | "medium" | "high";

/** What the agent says of an option in front of it. */
export interface OptionMarker {
  /** The predicted complexity of the change with this option. */
  level?: ComplexityLevel;
  /** The option the agent would take. */
  recommended?: true;
  /** What makes it complex, or why it is recommended. */
  why?: string;
  /** The option without the marker. */
  text: string;
}

/**
 * The marker an option starts with: its predicted complexity, whether it is
 * the recommended one, or both, with the reason (`[low]`, `[high: <why>]`,
 * `[low, recommended: <why>]`, `[recommended]`); markdown in, markdown out.
 * Null when it starts with none: also for a marker that is never closed, and
 * for a link that happens to be called "Medium". The reason may have brackets
 * of its own (`app/[id]/page.tsx`), and the marker may stand inside the
 * option's bold. It is written by hand, so a missing comma and "moderate" are
 * understood too.
 */
export function takeMarker(option: string): OptionMarker | null {
  const m = option.match(/^(\*\*|__)?\[((?:low|medium|moderate|high|recommended)(?:[\s,/+]+(?:low|medium|moderate|high|recommended))*)\s*(?=[:\]])/i);
  if (!m) return null;
  let end = m[0].length;
  for (let depth = 1; end < option.length; end++) {
    if (option[end] === "[") depth++;
    else if (option[end] === "]" && --depth === 0) break;
  }
  if (end === option.length || option[end + 1] === "(") return null;
  const words = m[2].toLowerCase().replaceAll("moderate", "medium").split(/[\s,/+]+/);
  const level = words.find((w): w is ComplexityLevel => w !== "recommended");
  const why = option.slice(m[0].length, end).replace(/^:/, "").trim();
  const bold = m[1] ?? "";
  const rest = option.slice(end + 1);
  // `**[high]** shared` had only the marker in bold, `**[high] shared**` has the option.
  const text = bold && rest.startsWith(bold) ? rest.slice(bold.length).trimStart() : bold + rest.trimStart();
  return { ...(level ? { level } : {}), ...(words.includes("recommended") ? { recommended: true } : {}), ...(why ? { why } : {}), text };
}

/** What a recommendation starts with, at the start of a line. */
const RECOMMENDED = /^\*{0,2}recommended\*{0,2}\s*:\s*\*{0,2}[ \t]*/im;

/** A description whose recommendation does not repeat the complexity of the option it names. */
export function plainRecommendation(description: string): string {
  const m = description.match(RECOMMENDED);
  if (!m) return description;
  const start = m.index! + m[0].length;
  const marked = takeMarker(description.slice(start));
  return marked ? description.slice(0, start) + marked.text : description;
}

const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();

/** The list items of a description, each with the lines it goes on in. */
const ITEMS = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.+(?:\n(?![ \t]*(?:[-*+]|\d+[.)])[ \t]|[ \t]*\n).+)*)/gm;

/**
 * What the agent recommends for a question: the option marked as recommended,
 * or else the paragraph that starts with `Recommended:` (a question without
 * options, or one of an earlier version). It is what "Accept recommendation"
 * notes as the answer, so an option comes with its reason: "No" alone says
 * little to whoever builds the idea.
 */
export function recommendationOf(description: string | undefined): string | undefined {
  if (!description) return undefined;
  for (const [, item] of description.matchAll(ITEMS)) {
    const option = takeMarker(item);
    if (!option?.recommended || !option.text) continue;
    const text = oneLine(option.text);
    return option.why ? `${text}${/[.!?…]$/.test(text) ? "" : "."} ${oneLine(option.why)}` : text;
  }
  const plain = plainRecommendation(description);
  const m = plain.match(RECOMMENDED);
  const found = m && plain.slice(m.index! + m[0].length).match(/^.+(?:\n(?!\s*\n).+)*/)?.[0];
  return (found && oneLine(found)) || undefined;
}

/** An option that starts with brackets of its own (not a link, a checkbox or a path like `[id]/page.tsx`), or with a marker that is never closed. */
const MARKER_LIKE = /^(?:\*\*|__)?\[(?:(?![ x]\])[^\]]*\](?:\*\*|__)?(?:\s|$)|(?:low|medium|moderate|high|recommended)\b[^\]]*$)/i;

/**
 * A question as the agent writes it for `mex question`: `# <title>` on the
 * first line, the description (markdown) after it. Throws with what is wrong,
 * also with the markers of the options: one that is not understood would be
 * shown to the user in its brackets.
 */
export function parseQuestion(source: string): NewGrillQuestion {
  const [first, ...rest] = source.trim().split("\n");
  const title = first.match(/^#\s+(.+)$/)?.[1].trim();
  if (!title) throw new Error("the first line must be `# <the question>`");
  const description = rest.join("\n").trim();
  const options = [...description.matchAll(ITEMS)].map((m) => m[1]);
  const wrong = options.find((o) => !takeMarker(o) && MARKER_LIKE.test(o));
  if (wrong) throw new Error(`the marker of an option is not understood: "${oneLine(wrong).slice(0, 80)}"; write [low], [medium: <why>] or [high: <why>], with ", recommended" after the level of the one you recommend ([low, recommended: <why>]), and put text that only looks like a marker in backticks`);
  if (options.filter((o) => takeMarker(o)?.recommended).length > 1) throw new Error("more than one option is marked as recommended; mark the one you would take");
  return description ? { title, description } : { title };
}

/** A grill as text, for `mex threads`: every question with what was said on it and where it ended up, and the user's note. */
export function formatGrill(round: string, threads: Thread[], note?: string): string {
  const list = grillQuestions(threads)
    .map((t) => {
      const status = grillStatus(t);
      const outcome =
        status === "answered"
          ? `**answer:** ${t.grill.answer}${t.grill.complexity ? `\n\n_(adds ${t.grill.complexity.level} complexity: ${t.grill.complexity.text})_` : ""}`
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
