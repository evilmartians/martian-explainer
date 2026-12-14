import { test } from "node:test";
import assert from "node:assert/strict";
import { formatThreads, hideNotes, splitNotes } from "./threads.ts";
import { parseQuestion } from "./grillQuestion.ts";
import type { Thread } from "./types.ts";

test("splitNotes takes the lines of notes off the end of an answer", () => {
  assert.deepEqual(splitNotes("Will do.\n\n@change: Rename `a` to `b`\n@change 2: none"), {
    text: "Will do.",
    edits: [{ text: "Rename `a` to `b`" }, { id: 2, text: null }],
    questions: [],
  });
  assert.deepEqual(splitNotes("Decided.\n@answer: first\n@question: Who? | It matters. | a | b | Recommended: a, it is simpler\n@question: When?\n@Answer: Private only"), {
    text: "Decided.",
    edits: [],
    questions: [{ title: "Who?", description: "It matters.\n\n- a\n- b\n\n**Recommended:** a, it is simpler" }, { title: "When?" }],
    answer: "Private only", // the last one written
  });
  assert.equal(splitNotes("Open again.\n@answer: none").answer, null);
  assert.deepEqual(splitNotes("Dropped.\n@irrelevant 3: sharing is dropped\n@irrelevant 4: none\n@irrelevant: no id").irrelevant, [{ id: 3, reason: "sharing is dropped" }, { id: 4, reason: null }]);
  assert.deepEqual(splitNotes("Decided.\n@note 3: partly answered here\n@note 4: none\n@note: no id").context, [{ id: 3, text: "partly answered here" }, { id: 4, text: null }]);
  assert.equal("answer" in splitNotes("No decision here.\n@answer is not a note"), false);
  // An answer that is nothing but notes is shown as it is.
  assert.deepEqual(splitNotes("@answer: Yes"), { text: "@answer: Yes", edits: [], questions: [] });
});

test("hideNotes hides the notes an answer being written ends with, however much of the last one is there", () => {
  assert.equal(hideNotes("Decided.\n\n@answer: Priv"), "Decided.");
  assert.equal(hideNotes("Decided.\n\n@answer: Private\n@quest"), "Decided.");
  assert.equal(hideNotes("Decided.\n@"), "Decided.");
  assert.equal(hideNotes("Decided.\n@mention someone"), "Decided.\n@mention someone");
});

test("parseQuestion reads a title line and an optional description", () => {
  assert.deepEqual(parseQuestion("# Private or shared?\n\nOptions: a; b.\n\n**Recommended:** a\n"), { title: "Private or shared?", description: "Options: a; b.\n\n**Recommended:** a" });
  assert.deepEqual(parseQuestion("#  Only a title "), { title: "Only a title" });
  assert.throws(() => parseQuestion("Private or shared?"), /first line must be/);
});

test("formatThreads prints a grill's questions with where each ended up", () => {
  const message = (author: "user" | "agent", text: string) => ({ id: 0, author, text, html: "", createdAt: "" });
  const threads: Thread[] = [
    { id: 1, anchor: { kind: "question", title: "A?" }, messages: [message("user", "Yes."), message("agent", "Noted.")], question: { by: "agent", description: "Why it matters.", answer: "Yes" } },
    { id: 2, anchor: { kind: "question", title: "B?" }, messages: [], question: { by: "user", skipped: true } },
    { id: 3, anchor: { kind: "question", title: "C?" }, messages: [], question: { by: "agent" } },
  ];
  const text = formatThreads("01", threads, "Plan it.");
  assert.match(text, /^### The user's note\n\nPlan it\.\n\n### Thread 01\/1 · question "A\?"\n\nWhy it matters\.\n\n\*\*user:\*\* Yes\.\n\n\*\*agent:\*\* Noted\.\n\n\*\*answer:\*\* Yes\n/);
  assert.match(text, /question "B\?"\n\n_\(no decision: the user left it undecided\)_\n/);
  assert.match(text, /question "C\?"\n\n_\(left open\)_\n$/);
  assert.doesNotMatch(text, /requested change/);
});
