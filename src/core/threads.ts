import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RequestedChange, Thread } from "./types.ts";
import { anchorQuote, describeAnchor } from "./anchor.ts";
import { composeQuestion, questionStatus, type NewQuestion } from "./grillQuestion.ts";

export { describeAnchor };

/** `threads.json` in a round directory: the comment threads of that round. */
export const THREADS_FILE = "threads.json";

export interface ThreadsFile {
  nextId: number;
  threads: Thread[];
  /** The reviewer's final note, left when finishing the review. */
  note?: string;
}

export function readThreadsFile(roundDir: string): ThreadsFile {
  const file = path.join(roundDir, THREADS_FILE);
  if (!existsSync(file)) return { nextId: 1, threads: [] };
  return JSON.parse(readFileSync(file, "utf8"));
}

/** A line that notes something at the end of an answer: `@change: …`, `@change 2: …`, `@answer: …`, `@question: …`, `@irrelevant 3: …`, `@note 3: …`. */
const NOTE_LINE = /^@(change|answer|question|irrelevant|note)(?:\s+(\d+))?\s*:(.*)$/i;
const NOTE_WORDS = ["@change", "@answer", "@question", "@irrelevant", "@note"];

/** What an answer does to the changes its thread has noted: adds one (no `id`), rewords one, or takes one back (`text` is null). */
export interface ChangeEdit {
  id?: number;
  text: string | null;
}

/** An answer without the lines it ends with, and what those lines note. */
export interface Notes {
  /** The answer the reader sees. */
  text: string;
  /** What it does to the changes the thread asks for. */
  edits: ChangeEdit[];
  /** A grill's question: the user's decision (the last `@answer:` line), null when it is taken back; absent when the answer notes none. */
  answer?: string | null;
  /** A grill: the questions this answer opens. */
  questions: NewQuestion[];
  /** A grill: the questions, by id, that this answer makes moot, with why; a null reason takes the mark back. */
  irrelevant?: Array<{ id: number; reason: string | null }>;
  /** A grill: what this answer means for other questions, by their id; a null text takes the note back. */
  context?: Array<{ id: number; text: string | null }>;
}

/**
 * An answer as its author wrote it -> the answer the reader sees and what it
 * notes. The author ends the answer with lines of their own:
 *
 * - for each change to the code the reviewer has asked for in it,
 *   `@change: <what to change>` notes a new one, `@change 2: <what to change>`
 *   rewords the thread's change 2 and `@change 2: none` takes it back;
 * - in a grill, `@answer: <the decision>` once the user has decided the
 *   thread's question (`@answer: none` takes the decision back),
 *   `@question: <title> | <description> | <option> | <option> | Recommended: <which>`
 *   for each new question it opens (see `composeQuestion`), and
 *   `@irrelevant 3: <why>` for each question the decision makes moot
 *   (`@irrelevant 3: none` when it matters again), and `@note 3: <what the
 *   decision means for question 3>` for each question it bears on
 *   (`@note 3: none` takes the note back).
 */
export function splitNotes(answer: string): Notes {
  const lines = answer.trimEnd().split("\n");
  const edits: ChangeEdit[] = [];
  const questions: NewQuestion[] = [];
  const irrelevant: NonNullable<Notes["irrelevant"]> = [];
  const context: NonNullable<Notes["context"]> = [];
  let decided: string | null | undefined;
  let end = lines.length;
  for (; end > 0; end--) {
    const line = lines[end - 1].trim();
    const m = line.match(NOTE_LINE);
    if (!m && line) break;
    if (!m) continue;
    const kind = m[1].toLowerCase();
    const text = m[3].trim();
    const none = !text || /^none\.?$/i.test(text);
    if (kind === "answer") {
      decided ??= none ? null : text;
    } else if (kind === "question") {
      const question = none ? null : composeQuestion(text.split("|"));
      if (question) questions.unshift(question);
    } else if (kind === "irrelevant") {
      if (m[2]) irrelevant.unshift({ id: Number(m[2]), reason: none ? null : text });
    } else if (kind === "note") {
      if (m[2]) context.unshift({ id: Number(m[2]), text: none ? null : text });
    } else if (m[2]) edits.unshift({ id: Number(m[2]), text: none ? null : text });
    else if (!none) edits.unshift({ text });
  }
  const text = lines.slice(0, end).join("\n").trimEnd();
  // An answer that is nothing but such lines is shown as it is: there is nothing else to show.
  if (!text) return { text: answer, edits: [], questions: [] };
  return { text, edits, questions, ...(decided === undefined ? {} : { answer: decided }), ...(irrelevant.length > 0 ? { irrelevant } : {}), ...(context.length > 0 ? { context } : {}) };
}

/** The changes of a thread after `edits`. A new one gets the next number; an edit of a change that is not there adds it. */
export function applyChangeEdits(changes: RequestedChange[], edits: ChangeEdit[]): RequestedChange[] {
  let next = [...changes];
  for (const { id, text } of edits) {
    const known = id !== undefined && next.some((c) => c.id === id);
    if (text === null) next = next.filter((c) => c.id !== id);
    else if (known) next = next.map((c) => (c.id === id ? { id, text } : c));
    else next.push({ id: Math.max(0, ...next.map((c) => c.id)) + 1, text });
  }
  return next;
}

/** An answer being written, without the lines of notes it may be ending with (see `splitNotes`), however much of the last one is there. */
export function hideNotes(soFar: string): string {
  const lines = soFar.split("\n");
  const last = lines.at(-1)!.trim().toLowerCase();
  if (last && !NOTE_WORDS.some((word) => last.startsWith(word) || word.startsWith(last))) return soFar;
  let end = lines.length - 1;
  while (end > 0 && (!lines[end - 1].trim() || NOTE_LINE.test(lines[end - 1].trim()))) end--;
  const text = lines.slice(0, end).join("\n");
  return text.trim() ? text : soFar;
}

/** `01/3` or `1/3` -> round `01`, thread 3. */
export function parseThreadRef(text: string): { round: string; id: number } | null {
  const m = text.trim().match(/^(\d+)\/(\d+)$/);
  return m ? { round: m[1].padStart(2, "0"), id: Number(m[2]) } : null;
}

/**
 * The threads of a round, and its final note, as markdown for the agent:
 * `previous.md` and `mex threads`. The note is the list of changes to make,
 * so the reader is told what a thread's requested change is worth without it.
 */
export function formatThreads(round: string, threads: Thread[], note?: string): string {
  const ask = "tell the reviewer which ones those are and make none of them unless they confirm";
  const rule = !threads.some((t) => t.changes?.length)
    ? ""
    : note
      ? `\n_The final review note is the list of changes to make. A **requested change** of a thread below that the note does not cover, in whatever words, was taken out of the note by the reviewer: ${ask}._\n`
      : `_No final review note is saved for this round, so the reviewer has not confirmed the **requested changes** of the threads below: ${ask}._\n\n`;
  const final = note ? `### Final review note\n\n${note}\n${rule}` : rule;
  if (threads.length === 0) return final ? `${final}\nNo comments were left on the code or the text.\n` : "No comments were left.\n";
  const list = threads
    .map((t) => {
      const head = `### Thread ${round}/${t.id} · ${describeAnchor(t.anchor)}`;
      const quoted = anchorQuote(t.anchor);
      const quote = quoted ? `\n> ${quoted.replace(/\n/g, "\n> ")}\n` : "";
      const messages = t.messages.map((m) => `**${m.author === "agent" ? "agent" : t.question ? "user" : "reviewer"}:** ${m.text}`).join("\n\n");
      const open = t.messages.at(-1)?.author === "user" ? "\n\n_(not answered)_" : "";
      const changes = (t.changes ?? []).map((c) => `\n\n**requested change:** ${c.text}`).join("");
      if (t.question) {
        const status = questionStatus(t);
        const outcome =
          status === "answered"
            ? `**answer:** ${t.question.answer}`
            : status === "irrelevant"
              ? `_(no longer relevant: ${t.question.irrelevant!.reason})_`
              : status === "skipped"
                ? "_(no decision: the user left it undecided)_"
                : "_(left open)_";
        const notes = (t.question.context ?? []).map((c) => `\n_(note: ${c.text})_\n`).join("");
        const described = (t.question.description ? `\n${t.question.description}\n` : "") + notes;
        return `${head}\n${described}${messages ? `\n${messages}\n` : ""}\n${outcome}\n`;
      }
      return `${head}\n${quote}\n${messages}${open}${changes}\n`;
    })
    .join("\n");
  // A grill has no changes to make: its note says what to do with the answers.
  if (threads.some((t) => t.question)) return note ? `### The user's note\n\n${note}\n\n${list}` : list;
  return note ? `${final}\n${list}` : `${final}${list}`;
}
