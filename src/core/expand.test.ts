import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiff, resolveDiffRef } from "./diff.ts";
import { layoutSlots, sections, windowsOf } from "./expand.ts";

// 60-line file; hunk 1 changes line 10, hunk 2 changes lines 40 and 46.
const patch = `diff --git a/f.txt b/f.txt
--- a/f.txt
+++ b/f.txt
@@ -7,7 +7,7 @@
 l7
 l8
 l9
-l10
+n10
 l11
 l12
 l13
@@ -37,13 +37,13 @@
 l37
 l38
 l39
-l40
+n40
 l41
 l42
 l43
 l44
 l45
-l46
+n46
 l47
 l48
 l49
`;
const diff = parseDiff(patch);
const file = diff[0];
const withSource = { ...file, lineCount: 60 };

const shape = (s: ReturnType<typeof sections>) => ({
  sections: s.sections.map(({ start, end, up, down, all }) => ({ start, end, up, down, all })),
  trailing: s.trailing,
});

test("the Code page shows the hunks with the hidden lines around them", () => {
  const layout = layoutSlots(withSource);
  assert.equal(layout.slots.length, 63); // 60 new lines + 3 deleted
  const base = windowsOf(layout, file.hunks);
  assert.deepEqual(shape(sections(layout, base, {})), {
    sections: [
      { start: 6, end: 13, up: 6, down: 0, all: true },
      { start: 37, end: 51, up: 23, down: 23, all: false },
    ],
    trailing: 11,
  });
});

test("expanding merges windows that meet", () => {
  const layout = layoutSlots(withSource);
  const base = windowsOf(layout, file.hunks);
  const s = sections(layout, base, { 0: { up: 0, down: 20 }, 1: { up: 3, down: 0 } });
  assert.deepEqual(shape(s).sections, [{ start: 6, end: 51, up: 6, down: 0, all: true }]);
  assert.equal(s.sections[0].downOwner, 1);
});

test("a snippet expands into the rest of its hunk and beyond", () => {
  const snippet = resolveDiffRef(diff, { path: "f.txt", from: 46, to: 46 })!;
  assert.equal(snippet.hunks[0].lines[0].text, "l45"); // trimmed to 2 lines around 46

  const layout = layoutSlots(withSource);
  const base = windowsOf(layout, snippet.hunks);
  assert.deepEqual(shape(sections(layout, base, {})), {
    sections: [{ start: 46, end: 50, up: 46, down: 0, all: false }],
    trailing: 12,
  });
  // Growing up reveals the changed line 40 of the same hunk.
  const grown = sections(layout, base, { 0: { up: 20, down: 0 } }).sections[0];
  assert.equal(layout.slots[grown.start].n, 26);
  assert.ok(layout.slots.slice(grown.start, grown.end + 1).some((s) => s.line?.text === "n40"));
});

test("without the full file, expanding stops at the edges of the hunks", () => {
  const snippet = resolveDiffRef(diff, { path: "f.txt", from: 46, to: 46 })!;
  const layout = layoutSlots(file);
  assert.deepEqual(layout.breaks, [8]);
  const base = windowsOf(layout, snippet.hunks);
  assert.deepEqual(shape(sections(layout, base, {})), {
    sections: [{ start: 17, end: 21, up: 9, down: 0, all: false }], // back to line 37, not into hunk 1
    trailing: 1,
  });
});
