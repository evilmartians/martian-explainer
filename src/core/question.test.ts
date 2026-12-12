import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatQuestionFile, isQuestionId, parseQuestionFile, questionId, questionNumber, replyParts } from "./question.ts";
import { QuestionRenderer } from "./questionPages.ts";
import { ProjectFiles } from "./projectFiles.ts";
import { git } from "./git.ts";
import { parseDiff } from "./diff.ts";

test("a question's id tells it from an aspect's", () => {
  const id = questionId(3, "How does the Answerer restart its session?");
  assert.equal(id, "q03-how-does-the-answerer-restart-its");
  assert.equal(questionNumber(id), 3);
  assert.equal(isQuestionId(id), true);
  assert.equal(isQuestionId("03-explain-data-changes"), false);
  assert.equal(questionId(1, "???"), "q01");
});

test("a page file is its title, the question as a quote, and the answer", () => {
  const source = formatQuestionFile({ title: "Session restarts", question: "How does it restart?\nAnd when?", body: "It does.\n\n> a quote of the answer's own" });
  assert.equal(source, "# Session restarts\n\n> How does it restart?\n> And when?\n\nIt does.\n\n> a quote of the answer's own\n");
  assert.deepEqual(parseQuestionFile(source), { title: "Session restarts", question: "How does it restart?\nAnd when?", body: "It does.\n\n> a quote of the answer's own" });
});

test("a reply without a title is all body", () => {
  assert.deepEqual(replyParts("It does.\n"), { title: "", body: "It does." });
  assert.deepEqual(replyParts("# Title\n\n> said so\n\nIt does."), { title: "Title", body: "> said so\n\nIt does." });
});

test("a reply being written is shown up to its last finished line, without a code block still open", () => {
  assert.deepEqual(replyParts("# Tit", true), { title: "", body: "" });
  assert.deepEqual(replyParts("# Title\n\nOne.\n\n@diff src/a", true), { title: "Title", body: "One." });
  assert.deepEqual(replyParts("# Title\n\nOne.\n\n```mermaid\nflowchart LR\n", true), { title: "Title", body: "One." });
  assert.deepEqual(replyParts("# Title\n\n```sh\nls\n```\nTwo.\n", true), { title: "Title", body: "```sh\nls\n```\nTwo." });
});

test("a page shows the change with @diff and the code as it is with @code", async () => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const targetDir = path.join(projectDir, ".mex", "reviews", "t");
  const dir = path.join(targetDir, "01", "questions");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(projectDir, "a.txt"), "one\ntwo\nthree\nfour\n");
  await writeFile(
    path.join(dir, "q01-how.md"),
    "# How\n\n> How does it work?\n\nSee [below](#more) and `a.txt:2-3`, not `b.txt` or `x.y`.\n\n```\na.txt\n```\n\n@diff a.txt\n\n@code a.txt:2-3\n\n## More\n\n@code a.txt:9\n\n@code ../outside.txt\n",
  );
  const diff = parseDiff("diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,2 @@\n one\n+two\n");
  const [page] = await new QuestionRenderer(targetDir, "01", diff).saved();
  assert.deepEqual({ id: page.id, title: page.title, question: page.question, status: page.status }, { id: "q01-how", title: "How", question: "How does it work?", status: "done" });
  const [text, change, code, heading, noLines, outside] = page.details;
  const html = text.type === "html" ? text.html : "";
  assert.match(html, /href="\/questions\/q01-how#more"/);
  // A name of a file that exists opens it beside the page; other code stays code.
  assert.match(html, /<a class="file-link" href="\/questions\/q01-how\?file=a.txt&amp;lines=2-3" noscroll><code>a.txt:2-3<\/code><\/a>, not <code>b.txt<\/code> or <code>x.y<\/code>/);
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
  assert.equal(questionId(1, "Почему так?"), "q01");
  assert.equal(questionId(2, "x".repeat(300) + " is what?"), `q02-${"x".repeat(40)}`);
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const targetDir = path.join(projectDir, ".mex", "reviews", "t");
  const dir = path.join(targetDir, "01", "questions");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "q01.md"), "# Why\n\n> Почему так?\n\nBecause.\n");
  // What is not a file that can be read is not a page, and does not take the others with it.
  await mkdir(path.join(dir, "q02-a-directory.md"));
  assert.deepEqual((await new QuestionRenderer(targetDir, "01", []).saved()).map((p) => p.id), ["q01"]);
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
