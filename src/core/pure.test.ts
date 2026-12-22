import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("core touches neither the disk, nor git, nor a process, and imports nothing of mex outside itself", () => {
  const core = path.dirname(fileURLToPath(import.meta.url));
  const files = readdirSync(core, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  assert.ok(files.length > 10);
  for (const file of files) {
    const source = readFileSync(path.join(core, file), "utf8");
    for (const [, from] of source.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      assert.ok(!from.startsWith("node:"), `${file} imports ${from}`);
      if (from.startsWith(".")) assert.ok(!path.relative(core, path.resolve(core, path.dirname(file), from)).startsWith(".."), `${file} imports ${from}`);
    }
    assert.ok(!/\b(process|Buffer)\./.test(source), `${file} uses what only Node has`);
  }
});
