import { test } from "node:test";
import assert from "node:assert/strict";
import { describeAnchor, findQuote, lineLabel, parseAnchor, quoteBefore, quoteStarts, sameAnchor } from "./anchor.ts";

test("parseAnchor keeps known fields of each kind", () => {
  assert.deepEqual(parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 3, extra: 1 }), { kind: "line", file: "a.ts", side: "new", line: 3 });
  assert.deepEqual(parseAnchor({ kind: "file", file: "a.ts" }), { kind: "file", file: "a.ts" });
  assert.deepEqual(parseAnchor({ kind: "text", aspect: "01-x", quote: "q" }), { kind: "text", aspect: "01-x", quote: "q" });
  assert.deepEqual(parseAnchor({ kind: "text", aspect: "01-x", quote: "q", before: "the second " }), { kind: "text", aspect: "01-x", quote: "q", before: "the second " });
  assert.deepEqual(parseAnchor({ kind: "decision", decision: "a1", question: "Retry?", before: "no quote " }), { kind: "decision", decision: "a1", question: "Retry?" });
  assert.deepEqual(parseAnchor({ kind: "decision", decision: "a1", question: "Retry?", extra: 1 }), { kind: "decision", decision: "a1", question: "Retry?" });
  assert.deepEqual(parseAnchor({ kind: "decision", decision: "a1", question: "Retry?", quote: "q" }), { kind: "decision", decision: "a1", question: "Retry?", quote: "q" });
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
  assert.throws(() => parseAnchor({ kind: "decision", decision: "a1" }), /question/);
  assert.throws(() => parseAnchor({ kind: "decision", decision: "a1", question: "Retry?", quote: "" }), /quote/);
  assert.throws(() => parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 2, startLine: "1" }), /startLine/);
});

test("describeAnchor names lines, ranges and files", () => {
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "new", line: 3 }), "a.ts:3");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "old", line: 3 }), "a.ts:3 (deleted line)");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "new", line: 5, startLine: 2 }), "a.ts:2-5");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "old", line: 5, startSide: "old", startLine: 2 }), "a.ts:2-5 (deleted lines)");
  assert.equal(describeAnchor({ kind: "line", file: "a.ts", side: "new", line: 7, startSide: "old", startLine: 4 }), "a.ts, deleted line 4 to line 7");
  assert.equal(describeAnchor({ kind: "file", file: "a.ts" }), "a.ts (whole file)");
  assert.equal(describeAnchor({ kind: "decision", decision: "a1", question: "Retry?", quote: "q" }), 'decision "Retry?"');
});

test("lineLabel and sameAnchor see the range start", () => {
  const single = { kind: "line", file: "a.ts", side: "new", line: 5 } as const;
  const range = { ...single, startLine: 2 };
  assert.equal(lineLabel(single), "Line 5");
  assert.equal(lineLabel(range), "Lines 2–5");
  assert.equal(sameAnchor(single, range), false);
  assert.equal(sameAnchor(range, { ...range, startSide: "new" }), true);
  assert.equal(sameAnchor({ kind: "file", file: "a.ts" }, single), false);
  const decision = { kind: "decision", decision: "a1", question: "Retry?" } as const;
  assert.equal(sameAnchor(decision, { ...decision, question: "Retry at all?" }), true);
  assert.equal(sameAnchor(decision, { ...decision, quote: "q" }), false);
  const text = { kind: "text", aspect: "01-x", quote: "q" } as const;
  assert.equal(sameAnchor(text, { ...text, before: "the second " }), false);
});

test("quoteBefore holds enough text to come back to the quoted words with findQuote", () => {
  const text = "The first comment asked for a rule. The second comment asked for less. The third comment asked for a dialog.";
  const starts = quoteStarts(text, "asked");
  assert.equal(starts.length, 3);
  for (const at of starts) {
    const before = quoteBefore(text, "asked", at);
    assert.equal(before.length, Math.min(at, 32));
    assert.equal(findQuote(text, "asked", before), at);
  }
  // Without `before` (an anchor saved when there was none): the first place.
  assert.equal(findQuote(text, " asked\n"), starts[0]);
  assert.equal(findQuote(text, "asked", "no such text before it "), -1);
  assert.equal(findQuote(text, "absent"), -1);
  assert.equal(findQuote(text, " "), -1);
});

test("quoteBefore is the whole text before a quote near the start, and grows where the text repeats", () => {
  assert.equal(quoteBefore("Asked twice, asked again.", "Asked", 0), "");
  assert.equal(quoteBefore("It asked twice.", "asked", 3), "It ");
  assert.equal(findQuote("It asked twice.", "asked", "It "), 3);

  const row = "the row that is the same every time: asked. ";
  const text = `Start. ${row}${row}${row}`;
  const last = quoteStarts(text, "asked").at(-1)!;
  const before = quoteBefore(text, "asked", last);
  assert.ok(before.length > 32);
  assert.equal(findQuote(text, "asked", before), last);
  // Overlapping places are told apart too.
  assert.deepEqual(quoteStarts("aaa", "aa"), [0, 1]);
  assert.equal(findQuote("aaa", "aa", quoteBefore("aaa", "aa", 1)), 1);
});

test("a comment on a slice's page names the page's file, not an aspect", async () => {
  const { describeAnchor } = await import("./anchor.ts");
  assert.equal(describeAnchor({ kind: "text", aspect: "s01-how-it-restarts", quote: "x" }), "text of the page slices/s01-how-it-restarts.md");
  assert.equal(describeAnchor({ kind: "text", aspect: "01-what", quote: "x" }), "text of aspect 01-what");
});

test("a comment with a deleted line of the whole change says so; one without is the same place in both views", async () => {
  const { anchorViews, describeAnchor, inView, parseAnchor, placesOf, sameAnchor } = await import("./anchor.ts");
  const deleted = { kind: "line", file: "a.ts", side: "old", line: 3 } as const;
  const whole = { ...deleted, patch: "full" } as const;
  assert.deepEqual(parseAnchor(whole), whole);
  const mixed = { kind: "line", file: "a.ts", side: "new", line: 7, startSide: "old", startLine: 4, patch: "full" } as const;
  assert.deepEqual(parseAnchor(mixed), mixed);
  // Lines of the new side are those of the file as it is: no patch to name.
  assert.deepEqual(parseAnchor({ kind: "line", file: "a.ts", side: "new", line: 3, patch: "full" }), { kind: "line", file: "a.ts", side: "new", line: 3 });
  assert.throws(() => parseAnchor({ ...deleted, patch: "diff" }), /patch/);

  assert.equal(sameAnchor(deleted, whole), false);
  assert.equal(describeAnchor(whole), "a.ts:3 (deleted line of the whole change)");
  assert.equal(describeAnchor({ ...whole, line: 5, startLine: 2 }), "a.ts:2-5 (deleted lines of the whole change)");
  assert.equal(describeAnchor(mixed), "a.ts, deleted line 4 to line 7 (of the whole change)");

  assert.deepEqual([inView(deleted, false), inView(deleted, true)], [true, false]);
  assert.deepEqual([inView(whole, false), inView(whole, true)], [false, true]);
  // A range of the new side with deleted lines of the whole change between its ends is of that patch too.
  const over = { kind: "line", file: "a.ts", side: "new", line: 5, startSide: "new", startLine: 2, patch: "full" } as const;
  assert.deepEqual(parseAnchor(over), over);
  assert.equal(describeAnchor(over), "a.ts:2-5 (of the whole change)");
  assert.deepEqual([inView(over, false), inView(over, true)], [false, true]);
  const added = { kind: "line", file: "a.ts", side: "new", line: 3 } as const;
  assert.deepEqual([inView(added, false), inView(added, true)], [true, true]);

  const line = (kind: "context" | "add" | "del", oldNumber: number | null, newNumber: number | null) => ({ kind, oldNumber, newNumber, text: "", html: "" });
  const file = (path: string, newStart: number, lines: ReturnType<typeof line>[]) => placesOf({ path, hunks: [{ newStart, newLines: lines.filter((l) => l.kind !== "del").length, lines }] } as never);
  // The round's diff changes line 3 of a.ts; the whole change also has lines 20-21 of it, a deleted line 7, and b.ts.
  const own = [file("a.ts", 2, [line("context", 2, 2), line("del", 3, null), line("add", null, 3)])];
  const full = [file("a.ts", 2, [line("context", 2, 2), line("add", null, 3)]), file("a.ts", 20, [line("del", 7, null), line("add", null, 20), line("context", 8, 21)]), file("b.ts", 1, [line("add", null, 1)])];
  full[0] = { path: "a.ts", added: [...full[0].added, ...full[1].added], deleted: full[1].deleted };
  full.splice(1, 1);
  const views = (a: Parameters<typeof anchorViews>[0]) => anchorViews(a, own, full);
  assert.deepEqual(views(added), { own: true, whole: true });
  assert.deepEqual(views({ ...added, line: 21 }), { own: false, whole: true }, "a line only the whole change has in a hunk");
  assert.deepEqual(views({ ...added, line: 9 }), { own: true, whole: true }, "a line no hunk has: wherever its file is");
  assert.deepEqual(views({ ...added, file: "b.ts", line: 9 }), { own: false, whole: true }, "such a line of a file only the whole change has");
  assert.deepEqual(views(deleted), { own: true, whole: false }, "a deleted line of the round's diff is not one of the whole change");
  assert.deepEqual(views({ ...whole, line: 7 }), { own: false, whole: true });
  assert.deepEqual(views({ kind: "file", file: "a.ts" }), { own: true, whole: true });
  assert.deepEqual(views({ kind: "file", file: "b.ts" }), { own: false, whole: true });
  assert.deepEqual(views({ kind: "file", file: "c.ts" }), { own: false, whole: false });
  assert.deepEqual(anchorViews({ ...added, line: 21 }, own, undefined), { own: true, whole: false }, "a round with no whole change");
  assert.deepEqual(views({ kind: "text", aspect: "01-what", quote: "x" }), { own: false, whole: false });
});
