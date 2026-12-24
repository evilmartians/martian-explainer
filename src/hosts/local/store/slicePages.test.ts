import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sliceId } from "../../../core/slice.ts";
import { ProjectFiles } from "../code/projectFiles.ts";
import { git } from "../../../engine/git/git.ts";
import { parseDiff } from "../../../core/diff.ts";
import { savedSlices, sliceRenderer } from "./slicePages.ts";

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
  const [page] = await savedSlices(targetDir, "01", sliceRenderer(targetDir, "01", diff));
  assert.deepEqual({ id: page.id, title: page.title, question: page.question, status: page.status }, { id: "s01-how", title: "How", question: "How does it work?", status: "done" });
  assert.deepEqual([page.refs, page.proposed], [[{ path: "a.txt", from: 2, to: 2 }], false]);
  const [text, change, code, heading, noLines, outside] = page.details;
  const html = text.type === "html" ? text.html : "";
  assert.match(html, /href="\/reviews\/t\/slices\/s01-how#more"/);
  // A name of a file that exists opens it beside the page; other code stays code.
  assert.match(html, /<a class="file-link" href="\/reviews\/t\/slices\/s01-how\?file=a.txt&amp;lines=2-3" noscroll><code>a.txt:2-3<\/code><\/a>, not <code>b.txt<\/code> or <code>x.y<\/code>/);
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
  assert.deepEqual((await savedSlices(targetDir, "01", sliceRenderer(targetDir, "01", []))).map((p) => p.id), ["s01"]);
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
