import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAspect, renderInline, renderMarkdown, renderPageBody } from "./aspect.ts";
import { renderDescription } from "./grill/render.ts";
import { readThreadsFile } from "../hosts/local/store/threads.ts";

const HOSTILE = [
  "<script>alert(1)</script>",
  "text <img src=x onerror=alert(1)> text",
  "<code><img src=x onerror=alert(1)//",
  "<pre>\n<img src=x onerror=alert(1)>\n</pre>",
  "<div onclick=alert(1)>\n\n**bold**\n\n</div>",
  "<svg/onload=alert(1)>",
  "- [ ] <img src=x onerror=alert(1)>\n\n- [x] loose",
  "| a |\n| - |\n| <img src=x onerror=alert(1)> |",
  "[click](javascript:alert(1))",
  "[click](JaVaScRiPt:alert(1))",
  "[click](javascript&colon;alert(1))",
  "[click](&#106;avascript:alert(1))",
  "[click](<java\tscript:alert(1)>)",
  "[click](data:text/html,<script>alert(1)</script>)",
  "<javascript:alert(1)>",
  "![x](javascript:alert(1))",
  '![x](x "a\\" onerror=\\"alert(1)")',
  '[x](https://a.b "a\\" onclick=\\"alert(1)")',
  "```html\n<script>alert(1)</script>\n```",
  '```"><script>alert(1)</script>\nx\n```',
];

/** The tags of some HTML, as a browser would find them, with their attributes. */
const tags = (html: string) => [...html.matchAll(/<([a-z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>?/gi)].map((m) => ({ name: m[1].toLowerCase(), attrs: m[2].replace(/"[^"]*"/g, '""'), hrefs: [...m[2].matchAll(/(?:href|src)="([^"]*)"/g)].map((a) => a[1]) }));

function assertHarmless(html: string, source: string) {
  for (const { name, attrs, hrefs } of tags(html)) {
    assert.ok(!["script", "svg", "iframe", "object", "style"].includes(name), `<${name}> from ${source}: ${html}`);
    assert.doesNotMatch(attrs, /\bon\w+\s*=/i, `a handler from ${source}: ${html}`);
    for (const href of hrefs) assert.doesNotMatch(href.split(/[/?#]/)[0], /^(?!https?:|mailto:).*[:&]/i, `an address from ${source}: ${html}`);
  }
}

const html = (blocks: ReturnType<typeof renderPageBody>) => blocks.map((b) => (b.type === "html" ? b.html : "")).join("");

test("nothing hostile in any kind of text becomes HTML that runs", () => {
  for (const source of HOSTILE) {
    assertHarmless(renderMarkdown(source), source);
    assertHarmless(renderInline(source), source);
    assertHarmless(renderDescription(`${source}\n\n- (recommended, high: ${source.split("\n")[0]}) ${source.split("\n")[0]}`), source);
    assertHarmless(html(renderPageBody("s01", source, [])), source);
    const aspect = parseAspect("01", `# Q\n\n${source}\n\n---\n\n${source}`, []);
    assertHarmless(aspect.summaryHtml, source);
    assertHarmless(html(aspect.details), source);
  }
});

test("HTML is shown as it was written; a line break is one, a comment is dropped", () => {
  assert.equal(renderMarkdown("use `<b>` or <b>this</b>"), "<p>use <code>&lt;b&gt;</code> or &lt;b&gt;this&lt;/b&gt;</p>\n");
  assert.equal(renderMarkdown("one<br/>two<!-- note --> three"), "<p>one<br>two three</p>\n");
  assert.equal(renderMarkdown("Array<string> & a < b"), "<p>Array&lt;string&gt; &amp; a &lt; b</p>\n");
});

test("ordinary addresses stay links", () => {
  for (const href of ["https://a.b/c?d=e&f=g", "http://a.b", "mailto:a@b.c", "#section", "/code", "docs/a.md", "?round=01&x=1"]) assert.match(renderMarkdown(`[x](${href})`), /<a href="/, href);
  assert.match(renderMarkdown("![x](media/a.png)"), /<img class="media" src="media\/a\.png"/);
  assert.match(renderMarkdown("- [x] done"), /<input[^>]*checkbox/);
});

test("saved comments are rendered anew", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const message = { id: 2, author: "agent", text: "hi", html: "<script>alert(1)</script>", createdAt: "" };
  await writeFile(path.join(dir, "threads.json"), JSON.stringify({ nextId: 3, threads: [{ id: 1, anchor: { kind: "file", file: "a" }, messages: [message] }] }));
  assert.equal(readThreadsFile(dir).threads[0].messages[0].html, "<p>hi</p>\n");
});
