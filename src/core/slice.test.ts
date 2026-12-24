import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { formatSliceFile, isSliceId, otherDiff, otherOf, parseSliceFile, sliceDiff, sliceId, sliceNumber, replyParts } from "./slice.ts";
import { git } from "../engine/git/git.ts";
import { parseDiff } from "./diff.ts";

test("a question's id tells it from an aspect's", () => {
  const id = sliceId(3, "How does the Answerer restart its session?");
  assert.equal(id, "s03-how-does-the-answerer-restart-its");
  assert.equal(sliceNumber(id), 3);
  assert.equal(isSliceId(id), true);
  assert.equal(isSliceId("03-explain-data-changes"), false);
  assert.equal(sliceId(1, "???"), "s01");
});

test("a slice file is its title, the question as a quote, its part of the diff and the text", () => {
  const source = formatSliceFile({ title: "Session restarts", question: "How does it restart?\nAnd when?", refs: [], body: "It does.\n\n> a quote of the answer's own" });
  assert.equal(source, "# Session restarts\n\n> How does it restart?\n> And when?\n\nIt does.\n\n> a quote of the answer's own\n");
  assert.deepEqual(parseSliceFile(source), { title: "Session restarts", question: "How does it restart?\nAnd when?", refs: [], body: "It does.\n\n> a quote of the answer's own" });
  const refs = [{ path: "src/a.ts", from: 3, to: 9 }, { path: "src/b c.ts" }, { path: "src/d.ts", from: 4, to: 4 }];
  const cut = formatSliceFile({ title: "Restarts", question: "How?", refs, body: "It does." });
  assert.equal(cut, "# Restarts\n\n> How?\n\n@slice src/a.ts:3-9\n@slice src/b c.ts\n@slice src/d.ts:4\n\nIt does.\n");
  assert.deepEqual(parseSliceFile(cut), { title: "Restarts", question: "How?", refs, body: "It does." });
});

test("the @slice lines of a reply are its part of the diff, not its text; in a code block they are code", () => {
  assert.deepEqual(replyParts("# T\n@slice a.ts:1-2\n\nText.\n\n```\n@slice b.ts\n```\n@slice c.ts\n"), {
    title: "T",
    refs: [{ path: "a.ts", from: 1, to: 2 }, { path: "c.ts" }],
    body: "Text.\n\n```\n@slice b.ts\n```",
  });
});

const PATCH = [
  "diff --git a/a.txt b/a.txt",
  "--- a/a.txt",
  "+++ b/a.txt",
  "@@ -1,9 +1,9 @@",
  " one",
  "-two",
  "+TWO",
  " three",
  " four",
  " five",
  " six",
  "-seven",
  " eight",
  "+nine",
  "diff --git a/b.txt b/b.txt",
  "--- a/b.txt",
  "+++ b/b.txt",
  "@@ -1,1 +1,2 @@",
  " b",
  "+bb",
  "diff --git a/c.png b/c.png",
  "Binary files a/c.png and b/c.png differ",
  "",
].join("\n");
const changes = (files: ReturnType<typeof parseDiff>) => files.map((f) => `${f.path}: ${f.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context").map((l) => (l.kind === "add" ? "+" : "-") + l.text)).join(" ")}`);

test("a slice's diff is the changes its @slice lines name, each whole, with the file's key", () => {
  const diff = parseDiff(PATCH);
  // Line 2 is half of a replacement: the removed line comes with it. The removal of "seven" has no line of its own: a range that ends next to it holds it.
  const first = sliceDiff(diff, [{ path: "a.txt", from: 2, to: 2 }]);
  assert.deepEqual(changes(first), ["a.txt: -two +TWO"]);
  assert.equal(first[0].key, diff[0].key);
  assert.deepEqual([first[0].additions, first[0].deletions], [1, 1]);
  assert.deepEqual(changes(sliceDiff(diff, [{ path: "a.txt", from: 5, to: 6 }])), ["a.txt: -seven"]);
  assert.deepEqual(changes(sliceDiff(diff, [{ path: "a.txt", from: 4, to: 4 }])), []);
  // The file as a whole is the file of the diff itself, in the order of the diff.
  const whole = sliceDiff(diff, [{ path: "c.png" }, { path: "a.txt" }, { path: "gone.txt" }]);
  assert.deepEqual(whole, [diff[0], diff[2]]);
  assert.equal(sliceDiff(diff, [{ path: "a.txt", from: 1, to: 9 }])[0], diff[0]);
  assert.deepEqual(sliceDiff(diff, []), []);
});

test("what no slice holds is the diff of Other", () => {
  const diff = parseDiff(PATCH);
  assert.deepEqual(changes(otherDiff(diff, [[{ path: "a.txt", from: 1, to: 3 }], [{ path: "b.txt" }, { path: "a.txt", from: 2, to: 2 }]])), ["a.txt: -seven +nine", "c.png: "]);
  assert.deepEqual(otherDiff(diff, [[{ path: "a.txt" }, { path: "b.txt", from: 2, to: 2 }], [{ path: "c.png" }]]), []);
  assert.deepEqual(otherDiff(diff, []), diff);
});

test("Other is what the written named slices leave out, once none is being written; a failed one holds nothing", () => {
  const slice = (proposed: boolean, status: "writing" | "done" | "failed") => ({ proposed, status });
  const [asked, done, failed, writing] = [slice(false, "done"), slice(true, "done"), slice(true, "failed"), slice(true, "writing")];
  assert.equal(otherOf([asked]), null);
  assert.equal(otherOf([done, writing]), null);
  assert.deepEqual(otherOf([asked, done, failed]), [done]);
  // Every named slice failed: all of the change is Other.
  assert.deepEqual(otherOf([failed, failed]), []);
  assert.deepEqual(otherDiff(parseDiff(PATCH), []).length, 3);
});

test("a hunk of removed lines alone is in a range that holds the line before it or after it", () => {
  const diff = parseDiff("diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -10 +9,0 @@\n-ten\n");
  assert.deepEqual(changes(sliceDiff(diff, [{ path: "a.txt", from: 9, to: 9 }])), ["a.txt: -ten"]);
  assert.deepEqual(changes(sliceDiff(diff, [{ path: "a.txt", from: 10, to: 12 }])), ["a.txt: -ten"]);
  assert.deepEqual(changes(sliceDiff(diff, [{ path: "a.txt", from: 11, to: 12 }])), []);
  assert.deepEqual(changes(sliceDiff(diff, [{ path: "a.txt", from: 1, to: 8 }])), []);
});

test("a reply without a title is all body", () => {
  assert.deepEqual(replyParts("It does.\n"), { title: "", refs: [], body: "It does." });
  assert.deepEqual(replyParts("# Title\n\n> said so\n\nIt does."), { title: "Title", refs: [], body: "> said so\n\nIt does." });
});

test("a reply being written is shown up to its last finished line, without a code block still open", () => {
  assert.deepEqual(replyParts("# Tit", true), { title: "", refs: [], body: "" });
  assert.deepEqual(replyParts("# Title\n\nOne.\n\n@diff src/a", true), { title: "Title", refs: [], body: "One." });
  assert.deepEqual(replyParts("# Title\n\nOne.\n\n```mermaid\nflowchart LR\n", true), { title: "Title", refs: [], body: "One." });
  assert.deepEqual(replyParts("# Title\n\n```sh\nls\n```\nTwo.\n", true), { title: "Title", refs: [], body: "```sh\nls\n```\nTwo." });
});
