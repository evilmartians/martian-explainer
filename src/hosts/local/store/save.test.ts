import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { saveJson } from "./save.ts";

const SRC = path.resolve(import.meta.dirname, "../../..");

test("a file is replaced whole, and nothing is left beside it", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mex-"));
  saveJson(path.join(dir, "a.json"), { a: "long ".repeat(100) });
  saveJson(path.join(dir, "a.json"), { a: 1 });
  assert.deepEqual([readdirSync(dir), readFileSync(path.join(dir, "a.json"), "utf8")], [["a.json"], '{\n  "a": 1\n}\n']);
});

test("the server writes no files itself: the ones of a review are the store's", () => {
  const files = readdirSync(path.join(SRC, "server"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  assert.ok(files.length > 10);
  // `appendFileSync` is left: the logs of the sessions, in the temp directory.
  assert.deepEqual(files.filter((f) => /\b(writeFile|rename|mkdir)(Sync)?\(/.test(readFileSync(path.join(SRC, "server", f), "utf8"))), []);
});
