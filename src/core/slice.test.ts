import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatSliceFile, isSliceId, otherDiff, otherOf, parseProposal, parseSliceFile, sliceDiff, sliceId, sliceNumber, replyParts } from "./slice.ts";
import { SliceRenderer } from "./slicePages.ts";
import { ProjectFiles } from "./projectFiles.ts";
import { git } from "./git.ts";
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

test("mex slices takes a title and what to explain for each of at least two slices", () => {
  assert.deepEqual(parseProposal("# The API\nHow orders are cancelled\non the server.\n\n# The UI\n\nThe cancel button.\n", 3).slices, [
    { id: "s03-the-api", title: "The API", question: "How orders are cancelled on the server." },
    { id: "s04-the-ui", title: "The UI", question: "The cancel button." },
  ]);
  assert.throws(() => parseProposal("# Only one\nIt.\n"), /at least two/);
  assert.throws(() => parseProposal("# A\n# B\nIt.\n"), /"A" has no line/);
  assert.throws(() => parseProposal("The API\n# B\nIt.\n"), /first line/);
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

test("a page shows the change with @diff and the code as it is with @code", async () => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const targetDir = path.join(projectDir, ".mex", "reviews", "t");
  const dir = path.join(targetDir, "01", "slices");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(projectDir, "a.txt"), "one\ntwo\nthree\nfour\n");
  await writeFile(
    path.join(dir, "s01-how.md"),
    "# How\n\n> How does it work?\n\n@slice a.txt:2\n\nSee [below](#more) and `a.txt:2-3`, not `b.txt` or `x.y`.\n\n```\na.txt\n```\n\n@diff a.txt\n\n@code a.txt:2-3\n\n## More\n\n@code a.txt:9\n\n@code ../outside.txt\n",
  );
  const diff = parseDiff("diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,2 @@\n one\n+two\n");
  const [page] = await new SliceRenderer(targetDir, "01", diff).saved();
  assert.deepEqual({ id: page.id, title: page.title, question: page.question, status: page.status }, { id: "s01-how", title: "How", question: "How does it work?", status: "done" });
  assert.deepEqual([page.refs, page.proposed], [[{ path: "a.txt", from: 2, to: 2 }], false]);
  const [text, change, code, heading, noLines, outside] = page.details;
  const html = text.type === "html" ? text.html : "";
  assert.match(html, /href="\/slices\/s01-how#more"/);
  // A name of a file that exists opens it beside the page; other code stays code.
  assert.match(html, /<a class="file-link" href="\/slices\/s01-how\?file=a.txt&amp;lines=2-3" noscroll><code>a.txt:2-3<\/code><\/a>, not <code>b.txt<\/code> or <code>x.y<\/code>/);
  assert.match(html, /<pre><code>a.txt\n<\/code><\/pre>/);
  assert.equal(change.type === "diff" && change.file?.path, "a.txt");
  assert.deepEqual(code.type === "code" && code.lines, [
    { number: 2, html: "two" },
    { number: 3, html: "three" },
  ]);
  assert.match(heading.type === "html" ? heading.html : "", /id="more"/);
  assert.equal(noLines.type === "code" && noLines.lines, null);
  assert.equal(outside.type === "code" && outside.lines, null);
});

test("a question without a word for its id is still a page, and a long first word does not make a long id", async () => {
  assert.equal(sliceId(1, "Почему так?"), "s01");
  assert.equal(sliceId(2, "x".repeat(300) + " is what?"), `s02-${"x".repeat(40)}`);
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const targetDir = path.join(projectDir, ".mex", "reviews", "t");
  const dir = path.join(targetDir, "01", "slices");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "s01.md"), "# Why\n\n> Почему так?\n\nBecause.\n");
  // What is not a file that can be read is not a page, and does not take the others with it.
  await mkdir(path.join(dir, "s02-a-directory.md"));
  assert.deepEqual((await new SliceRenderer(targetDir, "01", []).saved()).map((p) => p.id), ["s01"]);
});

test("a link that leads out of the project is not a file of it", async () => {
  const outside = await mkdtemp(path.join(tmpdir(), "mex-out-"));
  await writeFile(path.join(outside, "secret.txt"), "secret\n");
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const targetDir = path.join(projectDir, ".mex", "reviews", "t");
  await mkdir(path.join(targetDir, "01"), { recursive: true });
  await mkdir(path.join(projectDir, "src"));
  await writeFile(path.join(projectDir, "src", "a.txt"), "one\n");
  await symlink(outside, path.join(projectDir, "out"));
  await symlink(path.join(projectDir, "src"), path.join(projectDir, "inside"));
  const files = new ProjectFiles(targetDir);
  assert.equal(await files.lines("01", "out/secret.txt"), null);
  assert.deepEqual(await files.lines("01", "inside/a.txt"), ["one"]);
  assert.deepEqual(await files.lines("01", "src/a.txt"), ["one"]);
  assert.equal(await files.lines("01", "../x"), null);
});

test("what git ignores and git's own files are not shown; a file is read again when it has changed", async () => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const targetDir = path.join(projectDir, ".mex", "reviews", "t");
  await mkdir(path.join(targetDir, "01"), { recursive: true });
  await git(projectDir, ["init", "-q"]);
  await writeFile(path.join(projectDir, ".gitignore"), ".env\n");
  await writeFile(path.join(projectDir, ".env"), "KEY=1\n");
  await writeFile(path.join(projectDir, "a.txt"), "one\n");
  const files = new ProjectFiles(targetDir);
  assert.equal(await files.lines("01", ".env"), null);
  assert.equal(await files.exists("01", ".env"), false);
  assert.equal(await files.lines("01", ".git/config"), null);
  assert.deepEqual(await files.lines("01", ".gitignore"), [".env"]);
  assert.deepEqual(await files.lines("01", "a.txt"), ["one"]);
  await writeFile(path.join(projectDir, "a.txt"), "one\ntwo\n");
  assert.deepEqual(await files.lines("01", "a.txt"), ["one", "two"]);
  // A repository inside the project (a submodule) answers for its own files, by its own rules.
  const inner = path.join(projectDir, "vendor", "lib");
  await mkdir(inner, { recursive: true });
  await git(inner, ["init", "-q"]);
  await writeFile(path.join(inner, ".gitignore"), "secret.txt\n");
  await writeFile(path.join(inner, "x.txt"), "x\n");
  await writeFile(path.join(inner, "secret.txt"), "s\n");
  assert.deepEqual(await files.lines("01", "vendor/lib/x.txt"), ["x"]);
  assert.equal(await files.lines("01", "vendor/lib/secret.txt"), null);
  assert.equal(await files.lines("01", "vendor/lib/.git/config"), null);
});
