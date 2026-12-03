import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAspect, isSkipped, parseAspect, renderMarkdown } from "./aspect.ts";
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

test("an aspect without a separator shows nothing on the main page and everything on its own", () => {
  const a = parseAspect("07-x", "# Q\n\n- [Item](#item): costly.\n\n## Item\n\n@diff a.ts:2\n", diff);
  assert.equal(a.summaryHtml, "");
  assert.deepEqual(a.details.map((b) => b.type), ["html", "diff"]);
  assert.match((a.details[0] as { html: string }).html, /<h2 id="item">/);
  assert.equal(a.problems?.length, 1);
  assert.match(a.problems![0], /no "---" line/);
});

test("a well-formed aspect has no problems", () => {
  assert.equal(parseAspect("01-x", "# Q\n\nSummary.\n\n---\n\nDetails.\n", diff).problems, undefined);
  assert.equal(parseAspect("01-x", "# Q\n\nSummary.\n\n---\n", diff).problems, undefined);
});

test("checks the aspect file format", () => {
  assert.deepEqual(checkAspect("# Q\n"), []);
  assert.deepEqual(checkAspect("# Q\n\n---\n\n"), []);
  assert.deepEqual(checkAspect("# Q\n\nSummary.\n\n---\n"), []);
  assert.deepEqual(checkAspect("# Q\n\nSummary.\n\n---\n\n## Details\n"), []);
  assert.match(checkAspect("# Q\n\nOnly a summary.\n").join(), /no "---" line/);
  // `---` right under text is a setext heading underline, not a separator.
  assert.match(checkAspect("# Q\n\nSummary.\n---\n\nDetails.\n").join(), /^Line 4: .*empty line before it/);
  assert.match(checkAspect("# Q\n\n---\n\nDetails.\n").join(), /summary .* is empty/);
  assert.match(checkAspect("Summary.\n\n---\n\nDetails.\n").join(), /"# <question>" heading/);
  // A `---` inside fenced code does not count.
  assert.match(checkAspect("# Q\n\n```\n\n---\n```\n").join(), /no "---" line/);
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
  const a = parseAspect("01-x", "# Q\n\n![The new button](media/button.png)\n\n![Cancelling](media/cancel.mp4)\n\n![ext](https://e.com/x.png)\n\n---\n", diff);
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

test("gives a summary item its title line and likelihood mark, keeping the text", () => {
  const a = parseAspect("05-x", "# Q\n\n- [Free text](#free-text): anything can be stored, `x` too.\n\n  Possible: only one writer today.\n\n- plain item\n\n---\n\n## Free text\n", diff);
  assert.match(a.summaryHtml, /<li class="item"><p><span class="item-title"><a href="\/aspects\/05-x#free-text">Free text<\/a><\/span><span class="item-sep">: <\/span><span class="item-text">anything can be stored, <code>x<\/code> too\.<\/span><\/p>/);
  assert.match(a.summaryHtml, /<p class="item-likelihood"><span class="likelihood likelihood-possible">Possible<\/span><span class="item-sep">: <\/span>only one writer today\.<\/p>/);
  assert.match(a.summaryHtml, /<li>\s*<p>plain item<\/p>/);
  assert.equal(a.summaryHtml.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(), "Free text: anything can be stored, x too. Possible: only one writer today. plain item");
});

test("leaves a mermaid block as a diagram for the UI to draw, outside the quotable text", () => {
  const a = parseAspect("04-x", "# Q\n\ns\n\n---\n\n```mermaid\nflowchart LR\n  a --> b[\"<x>\"]\n```\n\n```ts\nconst a = 1;\n```\n", diff);
  const html = a.details.flatMap((b) => (b.type === "html" ? [b.html] : [])).join("");
  assert.match(html, /<div class="diagram" data-unquoted><pre><code>flowchart LR\n {2}a --&gt; b\[&quot;&lt;x&gt;&quot;\]<\/code><\/pre><\/div>/);
  assert.match(html, /<pre><code class="language-ts">/);
});

test("keeps a mermaid block in a comment as code", () => {
  assert.match(renderMarkdown("```mermaid\nflowchart LR\n  a --> b\n```\n"), /^<pre><code class="language-mermaid">/);
});

test("keeps a list an ordinary list in the details, for links elsewhere and for task items", () => {
  const a = parseAspect(
    "05-x",
    "# Q\n\n- [RFC](https://e.com/doc#rollout): explains it.\n- [x] [Done](#done): applied.\n\n---\n\n## Done\n\n- [Done](#done): see above.\n",
    diff,
  );
  assert.doesNotMatch(a.summaryHtml, /class="item/);
  assert.match(a.summaryHtml, /<input [^>]*checked[^>]*type="checkbox"|type="checkbox"[^>]*checked/);
  const html = a.details.flatMap((b) => (b.type === "html" ? [b.html] : [])).join("");
  assert.doesNotMatch(html, /class="item/);
  assert.match(html, /<li><a href="\/aspects\/05-x#done">Done<\/a>: see above\.<\/li>/);
});
