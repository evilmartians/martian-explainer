import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAspect } from "./aspect.ts";
import { parseDiff } from "./diff.ts";
import { aspectSpecs } from "./review.ts";

const diff = parseDiff(
  ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1,2 +1,3 @@", " one", "+two", " three", ""].join("\n"),
);

test("splits question, summary and details", () => {
  const a = parseAspect("01-x", "# The question\n\nSummary *here*.\n\n---\n\nDetails.\n\n@diff a.ts:2\n\nMore.\n", diff);
  assert.equal(a.question, "The question");
  assert.match(a.summaryHtml, /<p>Summary <em>here<\/em>\.<\/p>/);
  assert.deepEqual(
    a.details.map((b) => (b.type === "html" ? "html" : `diff:${b.ref.path}:${b.file ? "ok" : "missing"}`)),
    ["html", "diff:a.ts:ok", "html"],
  );
});

test("keeps everything as summary when there is no separator", () => {
  const a = parseAspect("01-x", "# Q\n\nOnly a summary.\n", diff);
  assert.match(a.summaryHtml, /Only a summary/);
  assert.deepEqual(a.details, []);
});

test("ignores --- and @diff inside fenced code", () => {
  const a = parseAspect("01-x", "# Q\n\n```\n---\n@diff a.ts\n```\n\n---\n\nreal details\n", diff);
  assert.match(a.summaryHtml, /@diff a\.ts/);
  assert.equal(a.details.length, 1);
  assert.equal(a.details[0].type, "html");
});

test("marks unresolved references instead of failing", () => {
  const a = parseAspect("01-x", "# Q\n\ns\n\n---\n\n@diff missing.ts:1-2\n", diff);
  assert.deepEqual(a.details, [{ type: "diff", ref: { path: "missing.ts", from: 1, to: 2 }, file: null }]);
});

test("derives aspect file names from aspects.md", () => {
  const specs = aspectSpecs("preamble\n\n## Explain on high level\ntext\n## Tell about assumptions and rules which force non-beautiful changes\n");
  assert.deepEqual(
    specs.map((s) => s.file),
    ["01-explain-on-high-level.md", "02-tell-about-assumptions-and-rules-which.md"],
  );
  assert.equal(specs[1].question, "Tell about assumptions and rules which force non-beautiful changes");
});
