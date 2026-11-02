import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Comments } from "./comments.ts";

const anchor = { kind: "line", file: "a.txt", side: "new", line: 1 } as const;

test("a comment made after an abandoned wait reaches the next wait", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const gone = new AbortController();
  const abandoned = comments.wait(10_000, gone.signal);
  gone.abort();
  comments.comment("why?", { anchor });
  const next = await comments.wait(1_000);
  assert.deepEqual(await abandoned, { type: "timeout" });
  assert.equal(next.type, "comment");
  assert.equal((next as { text: string }).text, "why?");
});

test("an event that could not be delivered is handed out again", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.comment("why?", { anchor });
  const lost = await comments.wait(1_000);
  comments.undeliver(lost);
  assert.deepEqual(await comments.wait(1_000), lost);
});

test("finishing hands the final note to the agent and saves it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  comments.finish("  Looks good, ship it after the rename.  ");
  assert.deepEqual(await comments.wait(1_000), { type: "finished", note: "Looks good, ship it after the rename." });
  assert.equal(new Comments(dir).state().note, "Looks good, ship it after the rename.");
});

test("finishing without a note sends a plain finished event", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.finish("   ");
  assert.deepEqual(await comments.wait(1_000), { type: "finished" });
});
