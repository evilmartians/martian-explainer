import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { changeCount, parseDiff, parseDiffRef, resolveDiffRef, isNoise } from "./diff.ts";

const fixture = parseDiff(readFileSync(new URL("../../fixtures/sample/01/diff.patch", import.meta.url), "utf8"));

test("parses files, statuses and counts", () => {
  assert.deepEqual(
    fixture.map((f) => [f.path, f.status, f.additions, f.deletions, f.noise]),
    [
      ["db/migrations/20240501_add_order_status.sql", "added", 2, 0, false],
      ["package-lock.json", "modified", 3, 1, true],
      ["src/api/orders.ts", "modified", 17, 3, false],
      ["src/ui/OrderRow.tsx", "modified", 9, 2, false],
      ["src/ui/legacy.css", "deleted", 0, 3, false],
    ],
  );
});

test("numbers lines on both sides", () => {
  const hunk = fixture[2].hunks[0];
  assert.equal(hunk.oldLines, 16);
  assert.equal(hunk.newLines, 30);
  assert.equal(hunk.lines.filter((l) => l.kind !== "add").length, 16);
  assert.equal(hunk.lines.filter((l) => l.kind !== "del").length, 30);
  const last = hunk.lines.at(-1)!;
  assert.deepEqual([last.oldNumber, last.newNumber, last.text], [16, 30, "}"]);
});

test("handles renames and binaries", () => {
  const patch = [
    "diff --git a/old.png b/new.png",
    "similarity index 90%",
    "rename from old.png",
    "rename to new.png",
    "Binary files a/old.png and b/new.png differ",
    "",
  ].join("\n");
  const [f] = parseDiff(patch);
  assert.equal(f.status, "renamed");
  assert.equal(f.oldPath, "old.png");
  assert.equal(f.path, "new.png");
  assert.equal(f.binary, true);
});

test("reads the content ids of a file from its index line", () => {
  const binary = (index: string) => parseDiff(`diff --git a/a.png b/a.png\n${index}\nBinary files a/a.png and b/a.png differ\n`)[0];
  const changed = binary("index 0163c6a..1840da8 100644");
  assert.deepEqual([changed.oldBlob, changed.newBlob], ["0163c6a", "1840da8"]);
  const added = binary("new file mode 100644\nindex 0000000..2414c56");
  assert.deepEqual([added.status, added.oldBlob, added.newBlob], ["added", undefined, "2414c56"]);
  const deleted = binary("deleted file mode 100644\nindex cbb57ee..0000000");
  assert.deepEqual([deleted.status, deleted.oldBlob, deleted.newBlob], ["deleted", "cbb57ee", undefined]);
  assert.equal(fixture[2].oldBlob, "5555555");
  assert.equal(fixture[2].newBlob, "6666666");
});

test("the key of a binary file changes with its content, the key of a text file does not", () => {
  const binary = (index: string) => parseDiff(`diff --git a/a.png b/a.png\nindex ${index}\nBinary files a/a.png and b/a.png differ\n`)[0].key;
  assert.notEqual(binary("0163c6a..1840da8"), binary("0163c6a..2414c56"));
  const text = (index: string) => parseDiff(`diff --git a/f b/f\nindex ${index}\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n`)[0].key;
  assert.equal(text("0163c6a..1840da8"), text("0163c6a..2414c56"));
});

test("unquotes the paths of a rename", () => {
  const patch = [
    'diff --git "a/caf\\303\\251 old.png" "b/img/caf\\303\\251.png"',
    "similarity index 90%",
    'rename from "caf\\303\\251 old.png"',
    'rename to "img/caf\\303\\251.png"',
    "index 0163c6a..1840da8 100644",
    'Binary files "a/caf\\303\\251 old.png" and "b/img/caf\\303\\251.png" differ',
    "",
  ].join("\n");
  const [f] = parseDiff(patch);
  assert.deepEqual([f.status, f.oldPath, f.path, f.binary], ["renamed", "café old.png", "img/café.png", true]);
  // A path that begins with `a/` is not a prefix here.
  const [plain] = parseDiff("diff --git a/a/x.png b/b/x.png\nsimilarity index 100%\nrename from a/x.png\nrename to b/x.png\n");
  assert.deepEqual([plain.oldPath, plain.path], ["a/x.png", "b/x.png"]);
});

test("reads a path with spaces from an unquoted git header", () => {
  const [changed] = parseDiff("diff --git a/img/Screen Shot 1.png b/img/Screen Shot 1.png\nindex 0163c6a..1840da8 100644\nBinary files a/img/Screen Shot 1.png and b/img/Screen Shot 1.png differ\n");
  assert.deepEqual([changed.oldPath, changed.path, changed.status], ["img/Screen Shot 1.png", "img/Screen Shot 1.png", "modified"]);

  const [deleted] = parseDiff("diff --git a/my file.png b/my file.png\ndeleted file mode 100644\nindex cbb57ee..0000000\nBinary files a/my file.png and /dev/null differ\n");
  assert.deepEqual([deleted.oldPath, deleted.path, deleted.status], ["my file.png", "my file.png", "deleted"]);

  // A directory named like the prefix, and a name that repeats itself.
  assert.equal(parseDiff("diff --git a/b/x y b/b/x y\n")[0].path, "b/x y");
  assert.equal(parseDiff("diff --git a/x b/x b/x b/x\n")[0].path, "x b/x");

  const [renamed] = parseDiff("diff --git a/old name.png b/new name here.png\nsimilarity index 100%\nrename from old name.png\nrename to new name here.png\n");
  assert.deepEqual([renamed.oldPath, renamed.path], ["old name.png", "new name here.png"]);
});

test("parses quoted paths in git headers", () => {
  const patch = [
    'diff --git "a/docs/caf\\303\\251 notes.md" "b/docs/caf\\303\\251 notes.md"',
    'index 1111111..2222222 100644',
    '--- "a/docs/caf\\303\\251 notes.md"',
    '+++ "b/docs/caf\\303\\251 notes.md"',
    "@@ -1 +1 @@",
    "-a",
    "+b",
    "",
  ].join("\n");
  const [f] = parseDiff(patch);
  assert.equal(f.path, "docs/caf\u00e9 notes.md");
  assert.equal(f.status, "modified");
  assert.equal(f.hunks[0].lines.length, 2);
});

test("parses @diff references", () => {
  assert.deepEqual(parseDiffRef("src/a.ts"), { path: "src/a.ts" });
  assert.deepEqual(parseDiffRef("src/a.ts:12"), { path: "src/a.ts", from: 12, to: 12 });
  assert.deepEqual(parseDiffRef(" src/a.ts:12-40 "), { path: "src/a.ts", from: 12, to: 40 });
  assert.deepEqual(parseDiffRef("docs/my notes.md:3-4"), { path: "docs/my notes.md", from: 3, to: 4 });
  assert.equal(parseDiffRef("src/a.ts:12-"), null);
  assert.equal(parseDiffRef(":12"), null);
  assert.equal(parseDiffRef(""), null);
});

test("resolves a range to a trimmed hunk with context", () => {
  const file = resolveDiffRef(fixture, { path: "src/api/orders.ts", from: 23, to: 26 })!;
  assert.equal(file.hunks.length, 1);
  const nums = file.hunks[0].lines.map((l) => l.newNumber);
  assert.deepEqual(nums, [21, 22, 23, 24, 25, 26, 27, 28]);
  assert.equal(file.hunks[0].newStart, 21);
  assert.equal(file.hunks[0].oldStart, 12);
});

test("resolves deleted files by old line numbers", () => {
  const file = resolveDiffRef(fixture, { path: "src/ui/legacy.css", from: 2, to: 2 })!;
  assert.deepEqual(
    file.hunks[0].lines.map((l) => l.oldNumber),
    [1, 2, 3],
  );
});

test("returns null for unknown paths and ranges outside the diff", () => {
  assert.equal(resolveDiffRef(fixture, { path: "nope.ts" }), null);
  assert.equal(resolveDiffRef(fixture, { path: "src/api/orders.ts", from: 500, to: 600 }), null);
});

test("recognises generated files", () => {
  assert.equal(isNoise("yarn.lock"), true);
  assert.equal(isNoise("packages/a/pnpm-lock.yaml"), true);
  assert.equal(isNoise("src/lock.ts"), false);
});

test("counts the changes of a file: runs of changed lines, per hunk", () => {
  const [file] = parseDiff(
    [
      "diff --git a/a.txt b/a.txt",
      "--- a/a.txt",
      "+++ b/a.txt",
      "@@ -1,6 +1,6 @@",
      "-one",
      "+ONE",
      " two",
      "+two and a half",
      " three",
      "-four",
      "-five",
      " six",
      "@@ -20,2 +20,3 @@",
      " twenty",
      "+twenty-one",
      " twenty-two",
      "",
    ].join("\n"),
  );
  assert.equal(changeCount(file), 4);
});
