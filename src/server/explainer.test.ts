import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Explainer } from "./explainer.ts";
import type { AgentSession } from "./session.ts";

/** A review with one round and an explainer on `reply` sessions; `settled` resolves when no page is being written. */
async function setup(reply: (text: string, onText: (soFar: string) => void, onActivity: (activity: string) => void) => Promise<string>) {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const reviewDir = path.join(projectDir, ".mex", "reviews", "t");
  const roundDir = path.join(reviewDir, "01");
  await mkdir(path.join(roundDir, "aspects"), { recursive: true });
  await writeFile(path.join(roundDir, "diff.patch"), "THE DIFF");
  await writeFile(path.join(roundDir, "aspects", "01.md"), "# What?\nTHE ASPECT");
  const asked: string[] = [];
  let stops = 0;
  const open = (): AgentSession => ({ ask: (text, onText = () => {}, onActivity = () => {}) => (asked.push(text), reply(text, onText, onActivity)), stop: () => void stops++ });
  let wake = () => {};
  const explainer: Explainer = new Explainer({ open, reviewDir, cwd: () => projectDir, log: path.join(projectDir, "explainer.log"), silenceTimeoutMs: 200, onChange: () => wake() });
  const settled = () =>
    new Promise<void>((resolve) => {
      wake = () => explainer.pending("01").every((j) => j.status !== "writing") && resolve();
      wake();
    });
  return { roundDir, explainer, asked, settled, stops: () => stops };
}

test("a question gets a session with the review and the question, and its reply becomes the page", async () => {
  const seen: Array<string | undefined> = [];
  const { roundDir, explainer, asked, settled, stops } = await setup(async (_text, onText, onActivity) => {
    onActivity("Reading src/a.ts");
    seen.push(explainer.pending("01")[0].activity);
    onText("# Restarts\n\nIt ");
    seen.push(explainer.pending("01")[0].reply, explainer.pending("01")[0].activity);
    return "# Restarts\n\nIt restarts.\n\n@code src/a.ts:1-90";
  });
  const job = explainer.ask("01", "How does it restart?");
  assert.equal(job.id, "q01-how-does-it-restart");
  assert.equal(explainer.pending("01").length, 1);
  await settled();
  assert.deepEqual(seen, ["Reading src/a.ts", "# Restarts\n\nIt ", undefined]);
  assert.match(asked[0], /THE DIFF[^]*THE ASPECT[^]*<question>\nHow does it restart\?\n<\/question>/);
  assert.equal(await readFile(path.join(roundDir, "questions", "q01-how-does-it-restart.md"), "utf8"), "# Restarts\n\n> How does it restart?\n\nIt restarts.\n\n@code src/a.ts:1-90\n");
  assert.deepEqual(explainer.pending("01"), []);
  assert.equal(stops(), 1);
  // The next question is numbered after the saved page, and knows it.
  assert.equal(explainer.ask("01", "And then?").id, "q02-and-then");
  await settled();
  assert.match(asked[1], /<page id="q01-how-does-it-restart">/);
});

test("a page that could not be written stays listed with the reason, and can be asked for again", async () => {
  let fail = true;
  const { roundDir, explainer, settled } = await setup(async () => {
    if (fail) throw new Error("claude exited (code 1)\nmore");
    return "The answer.";
  });
  const { id } = explainer.ask("01", "Why?");
  await settled();
  assert.deepEqual(explainer.pending("01").map((j) => [j.status, j.error]), [["failed", "claude exited (code 1)"]]);
  assert.equal(existsSync(path.join(roundDir, "questions")), false);
  fail = false;
  explainer.retry("01", id);
  await settled();
  assert.deepEqual(explainer.pending("01"), []);
  assert.equal(await readFile(path.join(roundDir, "questions", `${id}.md`), "utf8"), "# Why?\n\n> Why?\n\nThe answer.\n");
});

test("an empty reply and a session gone silent are failures", async () => {
  const { explainer, settled } = await setup((text) => (text.includes("<question>\nSilent") ? new Promise(() => {}) : Promise.resolve("# Only a title\n")));
  explainer.ask("01", "Empty?");
  explainer.ask("01", "Silent?");
  await settled();
  assert.deepEqual(explainer.pending("01").map((j) => j.error), ["the page is empty", "the session went silent"]);
});

test("a page being written when the review is finished says so instead of waiting", async () => {
  const { roundDir, explainer } = await setup(() => new Promise(() => {}));
  explainer.ask("01", "How does it restart?");
  await new Promise((resolve) => setTimeout(resolve, 20));
  explainer.stop();
  const [job] = explainer.pending("01");
  assert.equal(job.status, "failed");
  assert.match(job.error ?? "", /review was finished/);
  assert.equal(existsSync(path.join(roundDir, "questions")), false);
});
