// The lines an answer to a grill's question ends with. Shared by the server
// and the tests; no Node APIs.

import { composeQuestion, takeMarker, type NewGrillQuestion } from "./questions.ts";

/** A line of a grill's notes: `@answer: …`, `@complexity: …`, `@question: …`, `@irrelevant 3: …`, `@note 3: …`. */
const GRILL_LINE = /^@(answer|complexity|question|irrelevant|note)(?:\s+(\d+))?\s*:(.*)$/i;
/** A line the review notes at the end of an answer too (`@change`, see ../threads.ts): it may stand among the grill's. */
const CHANGE_LINE = /^@change(?:\s+\d+)?\s*:/i;
const WORDS = ["@answer", "@complexity", "@question", "@irrelevant", "@note", "@change"];

/** What the answer to a question notes, and the answer without those lines. */
export interface GrillNotes {
  /** The answer without the grill's lines; `@change` lines are left in it for the review's own parser. */
  text: string;
  /** The user's decision (the last `@answer:` line), null when it is taken back; absent when the answer notes none. */
  answer?: string | null;
  /** What the decision adds in complexity (the last `@complexity:` line), null when the warning is taken back; absent when the answer notes none. */
  complexity?: { level: "medium" | "high"; text: string } | null;
  /** The questions this answer opens. */
  questions: NewGrillQuestion[];
  /** The questions, by id, that this answer makes moot, with why; a null reason takes the mark back. */
  irrelevant: Array<{ id: number; reason: string | null }>;
  /** What this answer means for other questions, by their id; a null text takes the note back. */
  context: Array<{ id: number; text: string | null }>;
}

/** What an `@complexity:` line says, marked like an option; without a marker it is a warning in full, and a low one is none. */
function addedComplexity(line: string): GrillNotes["complexity"] {
  const marked = takeMarker(line);
  if (!marked) return { level: "high", text: line };
  const text = [marked.why, marked.text].filter(Boolean).join(" ");
  return marked.level === "low" || !text ? null : { level: marked.level ?? "high", text };
}

/**
 * An answer as its author wrote it -> what it notes about the grill. The
 * author ends the answer with lines of their own:
 *
 * - `@answer: <the decision>` once the user has decided the thread's question
 *   (`@answer: none` takes the decision back);
 * - `@complexity: [medium: <what it adds>]` or `[high: <what it adds>]` when
 *   the decision makes the change more complex than it had to be (`@complexity: none` takes the warning back);
 * - `@question: <title> | <description> | <option> | <option> | Recommended: <which>`
 *   for each new question it opens (see `composeQuestion`);
 * - `@irrelevant 3: <why>` for each question the decision makes moot
 *   (`@irrelevant 3: none` when it matters again);
 * - `@note 3: <what the decision means for question 3>` for each question it
 *   bears on (`@note 3: none` takes the note back).
 */
export function splitGrillNotes(answer: string): GrillNotes {
  const lines = answer.trimEnd().split("\n");
  const notes: GrillNotes = { text: answer, questions: [], irrelevant: [], context: [] };
  const kept: string[] = [];
  let end = lines.length;
  for (; end > 0; end--) {
    const line = lines[end - 1].trim();
    const m = line.match(GRILL_LINE);
    if (!m) {
      if (line && !CHANGE_LINE.test(line)) break;
      kept.unshift(lines[end - 1]);
      continue;
    }
    const kind = m[1].toLowerCase();
    const text = m[3].trim();
    const none = !text || /^none\.?$/i.test(text);
    if (kind === "answer") {
      // Read from the end, so the first one met is the last one written: it is the one that holds.
      if (notes.answer === undefined) notes.answer = none ? null : text;
    } else if (kind === "complexity") {
      if (notes.complexity === undefined) notes.complexity = none ? null : addedComplexity(text);
    } else if (kind === "question") {
      const question = none ? null : composeQuestion(text.split("|"));
      if (question) notes.questions.unshift(question);
    } else if (kind === "irrelevant") {
      if (m[2]) notes.irrelevant.unshift({ id: Number(m[2]), reason: none ? null : text });
    } else if (m[2]) notes.context.unshift({ id: Number(m[2]), text: none ? null : text });
  }
  // An answer that is nothing but such lines is shown as it is, and notes nothing: there is nothing else to show.
  if (!lines.slice(0, end).join("\n").trim()) return { text: answer, questions: [], irrelevant: [], context: [] };
  notes.text = [...lines.slice(0, end), ...kept].join("\n").trimEnd();
  return notes;
}

/** An answer being written, without the lines of notes it may be ending with, however much of the last one is there. */
export function hideGrillNotes(soFar: string): string {
  const lines = soFar.split("\n");
  const last = lines.at(-1)!.trim().toLowerCase();
  if (last && !WORDS.some((word) => last.startsWith(word) || word.startsWith(last))) return soFar;
  let end = lines.length - 1;
  const noted = (line: string) => GRILL_LINE.test(line) || CHANGE_LINE.test(line);
  while (end > 0 && (!lines[end - 1].trim() || noted(lines[end - 1].trim()))) end--;
  const text = lines.slice(0, end).join("\n");
  return text.trim() ? text : soFar;
}
