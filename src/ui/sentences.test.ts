import { test } from "node:test";
import assert from "node:assert/strict";
import { splitSentences } from "./sentences.ts";

const split = (text: string, code?: (i: number) => boolean) => splitSentences(text, code).map(([a, b]) => text.slice(a, b));

test("a full stop, a question mark and an exclamation mark end a sentence", () => {
  assert.deepEqual(split("One here. Two there? Three!  Four"), ["One here.", "Two there?", "Three!", "Four"]);
});

test("closing brackets and quotes stay with their sentence", () => {
  assert.deepEqual(split('He said "stop." Then (really.) Done.'), ['He said "stop."', "Then (really.)", "Done."]);
});

test("a dot inside a word, a number or a file name is not an end", () => {
  assert.deepEqual(split("See orders.ts at v1.2 for 2.5 seconds. Next."), ["See orders.ts at v1.2 for 2.5 seconds.", "Next."]);
});

test("abbreviations and a lower-case word after the dot do not end a sentence", () => {
  assert.deepEqual(split("Use a cache, e.g. Redis. It vs. Them etc. and so on."), ["Use a cache, e.g. Redis.", "It vs. Them etc. and so on."]);
});

test("punctuation inside code is skipped", () => {
  const text = "Call a. B() first. Then stop.";
  const from = text.indexOf("a."), to = text.indexOf(" first");
  assert.deepEqual(split(text, (i) => i >= from && i < to), ["Call a. B() first.", "Then stop."]);
});

test("white space around sentences is left out, and empty text has none", () => {
  assert.deepEqual(splitSentences("  A.\n  B.  "), [[2, 4], [7, 9]]);
  assert.deepEqual(splitSentences("   "), []);
});
