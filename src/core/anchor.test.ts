import { test } from "node:test";
import assert from "node:assert/strict";
import { describeAnchor, lineLabel, parseAnchor, sameAnchor } from "./anchor.ts";

test("parseAnchor keeps known fields of each kind", () => {
  assert.deepEqual(parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 3, extra: 1 }), { kind: "line", file: "a.ts", side: "new", line: 3 });
  assert.deepEqual(parseAnchor({ kind: "file", file: "a.ts" }), { kind: "file", file: "a.ts" });
  assert.deepEqual(parseAnchor({ kind: "text", aspect: "01-x", quote: "q" }), { kind: "text", aspect: "01-x", quote: "q" });
});

test("parseAnchor reads a range, defaulting its start side", () => {
  assert.deepEqual(parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 5, startLine: 2 }), {
    kind: "line",
    file: "a.ts",
    side: "new",
    line: 5,
    startSide: "new",
    startLine: 2,
  });
  assert.deepEqual(parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 5, startSide: "old", startLine: 4 }).kind, "line");
});

test("parseAnchor stores a one-line range as a plain line", () => {
  assert.deepEqual(parseAnchor({ kind: "line", file: "a.ts", side: "old", line: 5, startLine: 5 }), { kind: "line", file: "a.ts", side: "old", line: 5 });
});

test("parseAnchor rejects malformed anchors", () => {
  assert.throws(() => parseAnchor(undefined), /kind/);
  assert.throws(() => parseAnchor({ kind: "line", file: "a.ts", side: "both", line: 1 }), /side/);
  assert.throws(() => parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 0 }), /line/);
  assert.throws(() => parseAnchor({ kind: "file", file: "" }), /file/);
  assert.throws(() => parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 2, startLine: "1" }), /startLine/);
});

test("describeAnchor names lines, ranges and files", () => {
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "new", line: 3 }), "a.ts:3");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "old", line: 3 }), "a.ts:3 (deleted line)");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "new", line: 5, startLine: 2 }), "a.ts:2-5");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "old", line: 5, startSide: "old", startLine: 2 }), "a.ts:2-5 (deleted lines)");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "new", line: 7, startSide: "old", startLine: 4 }), "a.ts, deleted line 4 to line 7");
  assert.equal(describeAnchor({ kind: "file", file: "a.ts" }), "a.ts (whole file)");
});

test("lineLabel and sameAnchor see the range start", () => {
  const single = { kind: "line", file: "a.ts", side: "new", line: 5 } as const;
  const range = { ...single, startLine: 2 };
  assert.equal(lineLabel(single), "Line 5");
  assert.equal(lineLabel(range), "Lines 2–5");
  assert.equal(sameAnchor(single, range), false);
  assert.equal(sameAnchor(range, { ...range, startSide: "new" }), true);
  assert.equal(sameAnchor({ kind: "file", file: "a.ts" }, single), false);
});
