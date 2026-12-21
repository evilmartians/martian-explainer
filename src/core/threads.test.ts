import { test } from "node:test";
import assert from "node:assert/strict";
import { formatThreads } from "./threads.ts";
import type { Thread } from "./types.ts";

const thread = (id: number, anchor: Thread["anchor"]): Thread => ({ id, anchor, messages: [{ id: 1, author: "user", text: "Which one?" }] }) as Thread;

test("formatThreads tells what a quote follows in the text", () => {
  const first = formatThreads("01", [thread(1, { kind: "text", aspect: "01-x", quote: "asked" })]);
  assert.match(first, /\n> asked\n\n\*\*reviewer:\*\* Which one\?/);
  assert.doesNotMatch(first, /quoted words follow/);

  const later = formatThreads("01", [thread(2, { kind: "text", aspect: "01-x", quote: "asked", before: "The third comment " })]);
  assert.match(later, /\n> asked\n\n_In the text the quoted words follow "…The third comment"\._\n\n\*\*reviewer:\*\*/);

  const decision = formatThreads("01", [thread(3, { kind: "decision", decision: "a1", question: "Retry?", quote: "retry", before: `${"x".repeat(200)} then ` })]);
  // Whole, however long: it is as long as it takes to tell the place from the earlier ones.
  assert.match(decision, new RegExp(`follow "…x{200} then"`));
});

test("formatThreads says which patch the deleted lines of the whole change are numbered by", () => {
  const plain = formatThreads("02", [thread(1, { kind: "line", file: "a.ts", side: "old", line: 3 })]);
  assert.doesNotMatch(plain, /full\.patch/);
  const whole = formatThreads("02", [thread(1, { kind: "line", file: "a.ts", side: "old", line: 3, patch: "full" })]);
  assert.match(whole, /Thread 02\/1 · a\.ts:3 \(deleted line of the whole change\)/);
  assert.match(whole, /numbered as in `full\.patch` of round 02/);
});
