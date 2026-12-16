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
