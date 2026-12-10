import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { skillPath, skills } from "./build.ts";

test("the committed SKILL.md files are what `pnpm run build:skills` writes", () => {
  for (const [file, text] of skills()) assert.equal(readFileSync(skillPath(file), "utf8"), text, `${file} is out of date: run \`pnpm run build:skills\``);
});
