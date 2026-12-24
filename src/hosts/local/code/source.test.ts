import { test } from "node:test";
import assert from "node:assert/strict";
import { diffGaps, parseDiff } from "../../../core/diff.ts";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { blobSize, readBlob } from "./source.ts";
import { matchesDiff } from "../../../core/diff.ts";

// Old: lines 1..10 "l1".."l10". New: "l3" replaced by two lines, "l8" deleted.
const patch = `diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -2,3 +2,4 @@
 l2
-l3
+n3a
+n3b
 l4
@@ -7,3 +8,2 @@
 l7
-l8
 l9
`;
const file = parseDiff(patch)[0];
const newLines = ["l1", "l2", "n3a", "n3b", "l4", "l5", "l6", "l7", "l9", "l10"];

test("gaps cover the unchanged lines around hunks with old-side offsets", () => {
  assert.deepEqual(diffGaps(file.hunks, newLines.length), [
    { start: 1, end: 1, offset: 0 },
    { start: 6, end: 7, offset: -1 }, // new 6 "l5" is old 5
    { start: 10, end: 10, offset: 0 }, // "l10" after the last hunk
  ]);
});

test("gaps around pure additions and deletions", () => {
  const add = parseDiff("diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -3,0 +4,2 @@\n+x\n+y\n")[0];
  assert.deepEqual(diffGaps(add.hunks, 7), [
    { start: 1, end: 3, offset: 0 },
    { start: 6, end: 7, offset: -2 },
  ]);
  const del = parseDiff("diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -5,2 +4,0 @@\n-x\n-y\n")[0];
  assert.deepEqual(diffGaps(del.hunks, 6), [
    { start: 1, end: 4, offset: 0 },
    { start: 5, end: 6, offset: 2 },
  ]);
});

test("a source matches only when every new-side line of the diff agrees", () => {
  assert.equal(matchesDiff(file, newLines), true);
  assert.equal(matchesDiff(file, newLines.map((l) => (l === "l9" ? "changed" : l))), false);
  assert.equal(matchesDiff(file, newLines.slice(0, 5)), false);
});

test("a blob is read from the round's own blobs, else from the project's git objects", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "mex-blob-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = path.join(dir, "project");
  const round = path.join(dir, "round");
  mkdirSync(project);
  mkdirSync(path.join(round, "blobs"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: project });
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]);
  writeFileSync(path.join(project, "a.png"), bytes);
  const id = execFileSync("git", ["hash-object", "-w", "a.png"], { cwd: project, encoding: "utf8" }).trim();
  writeFileSync(path.join(round, "blobs", "abc1234"), "saved");

  assert.deepEqual(await readBlob(round, project, id), bytes);
  assert.deepEqual(await readBlob(round, project, id.slice(0, 7)), bytes);
  assert.equal(String(await readBlob(round, null, "abc1234")), "saved");
  assert.equal(await readBlob(round, project, "abcdef0"), null);
  assert.equal(await readBlob(round, null, id), null);
  // Not an id: neither a path into the round nor an argument for git.
  assert.equal(await readBlob(round, project, "../review.json"), null);
  assert.equal(await readBlob(round, project, "HEAD"), null);

  // The size comes from the same places, and for the same ids only.
  assert.equal(await blobSize(round, project, id), bytes.length);
  assert.equal(await blobSize(round, null, "abc1234"), 5);
  assert.equal(await blobSize(round, project, "abcdef0"), null);
  assert.equal(await blobSize(round, null, id), null);
  assert.equal(await blobSize(round, project, "HEAD"), null);
});

test("a short id that fits a tree as well is read as the blob", async (t) => {
  const project = mkdtempSync(path.join(tmpdir(), "mex-blob-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const git = (args: string[], input?: string) => execFileSync("git", args, { cwd: project, encoding: "utf8", input }).trim();
  git(["init", "-q"]);
  writeFileSync(path.join(project, "a.txt"), "a");
  git(["add", "a.txt"]);
  const tree = git(["write-tree"]);
  // A blob whose id starts like the tree's: the id is the hash of a header and the content.
  const idOf = (content: string) => createHash(tree.length === 64 ? "sha256" : "sha1").update(`blob ${content.length}\0${content}`).digest("hex");
  let n = 0;
  while (idOf(`blob ${n}`).slice(0, 4) !== tree.slice(0, 4)) n++;
  const id = git(["hash-object", "-w", "--stdin"], `blob ${n}`);
  assert.equal(id, idOf(`blob ${n}`));
  assert.throws(() => git(["cat-file", "-t", id.slice(0, 4)]), "the short id is ambiguous to git");

  assert.equal(String(await readBlob(project, project, id.slice(0, 4))), `blob ${n}`);
  assert.equal(await blobSize(project, project, id.slice(0, 4)), `blob ${n}`.length);

  // Not a blob: no content, and so no size either.
  assert.equal(await readBlob(project, project, tree), null);
  assert.equal(await blobSize(project, project, tree), null);
});
