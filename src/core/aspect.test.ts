import { test } from "node:test";
import assert from "node:assert/strict";
import { isSkipped, parseAspect } from "./aspect.ts";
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
    a.details.map((b) => (b.type === "diff" ? `diff:${b.ref.path}:${b.file ? "ok" : "missing"}` : b.type)),
    ["html", "diff:a.ts:ok", "html"],
  );
});

test("keeps everything as summary when there is no separator", () => {
  const a = parseAspect("01-x", "# Q\n\nOnly a summary.\n", diff);
  assert.match(a.summaryHtml, /Only a summary/);
  assert.deepEqual(a.details, []);
});

test("an aspect with only its heading is skipped", () => {
  assert.equal(isSkipped("# Q\n"), true);
  assert.equal(isSkipped("# Q\n\n---\n\n"), true);
  assert.equal(isSkipped("# Q\n\nNot applicable.\n"), false);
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

test("points media references at the server and renders videos as players", () => {
  const a = parseAspect("01-x", "# Q\n\n![The new button](media/button.png)\n\n![Cancelling](media/cancel.mp4)\n\n![ext](https://e.com/x.png)\n", diff);
  assert.match(a.summaryHtml, /<a href="\/api\/media\/button\.png"[^>]*><img class="media" src="\/api\/media\/button\.png" alt="The new button"><\/a>/);
  assert.match(a.summaryHtml, /<video class="media" src="\/api\/media\/cancel\.mp4" controls/);
  assert.match(a.summaryHtml, /<img class="media" src="https:\/\/e\.com\/x\.png" alt="ext">/);
});

test("gives headings ids and points #links at the aspect page", () => {
  const a = parseAspect("05-x", "# Q\n\n- [SQL from `pieces`](#sql-from-pieces): costly.\n\n---\n\n## SQL from `pieces`\n\n@diff a.ts:2\n\n## SQL from pieces!\n", diff);
  assert.match(a.summaryHtml, /<a href="\/aspects\/05-x#sql-from-pieces">SQL from <code>pieces<\/code><\/a>/);
  const html = a.details.flatMap((b) => (b.type === "html" ? [b.html] : []));
  assert.match(html[0], /<h2 id="sql-from-pieces">SQL from <code>pieces<\/code><\/h2>/);
  assert.match(html[1], /<h2 id="sql-from-pieces-2">/);
});

test("embeds threads of earlier rounds with @thread", () => {
  const thread = { id: 3, anchor: { kind: "line" as const, file: "a.ts", side: "new" as const, line: 2 }, messages: [] };
  const a = parseAspect("01-x", "# Q\n\ns\n\n---\n\n@thread 1/3\n\n@thread 01/4\n", diff, { thread: (ref) => (ref.round === "01" && ref.id === 3 ? thread : null) });
  assert.deepEqual(a.details, [
    { type: "thread", ref: { round: "01", id: 3 }, thread },
    { type: "thread", ref: { round: "01", id: 4 }, thread: null },
  ]);
});

test("derives aspect file names from aspects.md", () => {
  const specs = aspectSpecs("preamble\n\n## Explain on high level\ntext\n## Tell about assumptions and rules which force compromises\n");
  assert.deepEqual(
    specs.map((s) => s.file),
    ["01-explain-on-high-level.md", "02-tell-about-assumptions-and-rules-which.md"],
  );
  assert.equal(specs[1].question, "Tell about assumptions and rules which force compromises");
});
