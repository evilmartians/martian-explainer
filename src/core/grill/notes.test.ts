import { test } from "node:test";
import assert from "node:assert/strict";
import { hideGrillNotes, splitGrillNotes } from "./notes.ts";
import { formatGrill, parseQuestion } from "./questions.ts";
import { splitChanges } from "../threads.ts";
import type { Thread } from "../types.ts";

test("splitGrillNotes takes the grill's lines off the end of an answer, and leaves the review's", () => {
  const empty = { questions: [], irrelevant: [], context: [] };
  assert.deepEqual(splitGrillNotes("Will do.\n\n@change: Rename `a` to `b`\n@change 2: none"), { text: "Will do.\n\n@change: Rename `a` to `b`\n@change 2: none", ...empty });
  const mixed = splitGrillNotes("Decided.\n@answer: first\n@change: Rename it\n@question: Who? | It matters. | a | b | Recommended: a, it is simpler\n@question: When?\n@Answer: Private only");
  assert.deepEqual(mixed, {
    ...empty,
    text: "Decided.\n@change: Rename it",
    questions: [{ title: "Who?", description: "It matters.\n\n- a\n- b\n\n**Recommended:** a, it is simpler" }, { title: "When?" }],
    answer: "Private only", // the last one written
  });
  assert.deepEqual(splitChanges(mixed.text), { text: "Decided.", edits: [{ text: "Rename it" }] });
  assert.equal(splitGrillNotes("Open again.\n@answer: none").answer, null);
  assert.deepEqual(splitGrillNotes("Dropped.\n@irrelevant 3: sharing is dropped\n@irrelevant 4: none\n@irrelevant: no id").irrelevant, [{ id: 3, reason: "sharing is dropped" }, { id: 4, reason: null }]);
  assert.deepEqual(splitGrillNotes("Decided.\n@note 3: partly answered here\n@note 4: none\n@note: no id").context, [{ id: 3, text: "partly answered here" }, { id: 4, text: null }]);
  assert.equal("answer" in splitGrillNotes("No decision here.\n@answer is not a note"), false);
  // An answer that is nothing but notes is shown as it is.
  assert.deepEqual(splitGrillNotes("@answer: Yes"), { text: "@answer: Yes", ...empty });
});

test("hideGrillNotes hides the notes an answer being written ends with, however much of the last one is there", () => {
  assert.equal(hideGrillNotes("Decided.\n\n@answer: Priv"), "Decided.");
  assert.equal(hideGrillNotes("Decided.\n\n@answer: Private\n@quest"), "Decided.");
  assert.equal(hideGrillNotes("Decided.\n@"), "Decided.");
  assert.equal(hideGrillNotes("Decided.\n@mention someone"), "Decided.\n@mention someone");
});

test("parseQuestion reads a title line and an optional description", () => {
  assert.deepEqual(parseQuestion("# Private or shared?\n\nOptions: a; b.\n\n**Recommended:** a\n"), { title: "Private or shared?", description: "Options: a; b.\n\n**Recommended:** a" });
  assert.deepEqual(parseQuestion("#  Only a title "), { title: "Only a title" });
  assert.throws(() => parseQuestion("Private or shared?"), /first line must be/);
});

test("parseQuestion refuses options whose marker would be shown to the user as it is", () => {
  const ask = (...options: string[]) => () => parseQuestion(`# Q?\n\nWhy.\n\n${options.map((o) => `- ${o}`).join("\n")}`);
  assert.throws(ask("[low] a", "[hard: a migration] b"), /not understood: "\[hard: a migration\] b"/);
  assert.throws(ask("**[severe]** a"), /not understood/);
  assert.throws(ask("[high: needs a migration", "[low] b"), /not understood/);
  assert.throws(ask("[low, recommended: x] a", "[recommended] b"), /more than one/);
  for (const fine of ["[low recommended: x] a", "[docs](https://example.com) say so", "[id]/page.tsx moves", "`[beta]` label", "[ ] a task", "[x] done", "plain"]) assert.doesNotThrow(ask(fine, "b"), fine);
});

test("formatGrill prints a grill's questions with where each ended up", () => {
  const message = (author: "user" | "agent", text: string) => ({ id: 0, author, text, html: "", createdAt: "" });
  const threads: Thread[] = [
    { id: 1, anchor: { kind: "grill", title: "A?" }, messages: [message("user", "Yes."), message("agent", "Noted.")], grill: { by: "agent", description: "Why it matters.", answer: "Yes" } },
    { id: 2, anchor: { kind: "grill", title: "B?" }, messages: [], grill: { by: "user", skipped: true } },
    { id: 3, anchor: { kind: "grill", title: "C?" }, messages: [], grill: { by: "agent" } },
  ];
  const text = formatGrill("01", threads, "Plan it.");
  assert.match(text, /^### The user's note\n\nPlan it\.\n\n### Question 01\/1 · A\?\n\nWhy it matters\.\n\n\*\*user:\*\* Yes\.\n\n\*\*agent:\*\* Noted\.\n\n\*\*answer:\*\* Yes\n/);
  assert.match(text, /· B\?\n\n_\(no decision: the user left it undecided\)_\n/);
  assert.match(text, /· C\?\n\n_\(left open\)_\n$/);
});

test("the last @answer line holds, also when it takes the decision back", () => {
  assert.equal(splitGrillNotes("Done.\n\n@answer: Private\n@answer: none").answer, null);
  assert.equal(splitGrillNotes("Done.\n\n@answer: none\n@answer: Private").answer, "Private");
});

test("@complexity is the warning about a decision: the last line holds, none takes it back", () => {
  const noted = splitGrillNotes("Shared, then.\n\n@answer: Shared\n@complexity: [high: needs an ACL; private would not]");
  assert.equal(noted.text, "Shared, then.");
  assert.equal(noted.answer, "Shared");
  assert.deepEqual(noted.complexity, { level: "high", text: "needs an ACL; private would not" });
  assert.deepEqual(splitGrillNotes("Fine.\n@complexity: [medium] a second list").complexity, { level: "medium", text: "a second list" });
  assert.deepEqual(splitGrillNotes("Fine.\n@complexity: needs an ACL").complexity, { level: "high", text: "needs an ACL" }, "without a level it is a warning");
  assert.equal(splitGrillNotes("Fine.\n@complexity: [low: a flag]").complexity, null);
  assert.equal(splitGrillNotes("Fine.\n@complexity: none").complexity, null);
  assert.equal("complexity" in splitGrillNotes("Fine.\n@answer: Private"), false);
  assert.equal(hideGrillNotes("Shared, then.\n@compl"), "Shared, then.");
});
