import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readViewed, setReviewedLines, setViewed } from "./viewed.ts";

function round(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(tmpdir(), "mex-viewed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("reviewed lines are kept per file, next to the viewed files", (t) => {
  const dir = round(t);
  setViewed(dir, ["a.ts@1"], true);
  setReviewedLines(dir, "b.ts@2", ["new:3", "old:3", "new:4"], true);
  setReviewedLines(dir, "b.ts@2", ["new:4"], true);
  assert.deepEqual(readViewed(dir), { files: ["a.ts@1"], lines: { "b.ts@2": ["new:3", "new:4", "old:3"] } });

  setViewed(dir, ["a.ts@1"], false);
  setReviewedLines(dir, "b.ts@2", ["new:3", "new:4"], false);
  assert.deepEqual(readViewed(dir), { files: [], lines: { "b.ts@2": ["old:3"] } });
});

test("a file with no reviewed lines left is dropped", (t) => {
  const dir = round(t);
  setReviewedLines(dir, "b.ts@2", ["new:3"], true);
  assert.deepEqual(setReviewedLines(dir, "b.ts@2", ["new:3"], false), { files: [], lines: {} });
});

test("a file key that names something every object has is a key like any other", (t) => {
  const dir = round(t);
  for (const key of ["constructor", "toString", "__proto__"]) setReviewedLines(dir, key, ["new:1"], true);
  assert.deepEqual(Object.keys(readViewed(dir).lines).sort(), ["__proto__", "constructor", "toString"]);
  assert.deepEqual(setReviewedLines(dir, "__proto__", ["new:1"], false).lines, { constructor: ["new:1"], toString: ["new:1"] });
});

test("a viewed.json written before lines could be reviewed still reads", (t) => {
  const dir = round(t);
  writeFileSync(path.join(dir, "viewed.json"), JSON.stringify({ files: ["a.ts@1"] }));
  assert.deepEqual(readViewed(dir), { files: ["a.ts@1"], lines: {} });
  assert.deepEqual(setReviewedLines(dir, "a.ts@1", ["new:1"], true), { files: ["a.ts@1"], lines: { "a.ts@1": ["new:1"] } });
});
