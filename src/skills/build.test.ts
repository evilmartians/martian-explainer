import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DETECTED_AGENTS } from "../server/agentWatch.ts";
import { skillPath, skills } from "./build.ts";
import { SHARED_SKILL_COMMANDS } from "./commands.ts";

test("the committed SKILL.md files are what `pnpm run build:skills` writes", () => {
  for (const [file, text] of skills()) assert.equal(readFileSync(skillPath(file), "utf8"), text, `${file} is out of date: run \`pnpm run build:skills\``);
});

test("every agent that `--agent auto` can tell has its commands", () => {
  assert.deepEqual(Object.keys(SHARED_SKILL_COMMANDS).sort(), [...DETECTED_AGENTS].sort());
});
