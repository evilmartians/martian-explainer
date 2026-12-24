import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { JobRunner } from "../engine/jobs.ts";
import type { AskedSlice } from "../hosts/local/store/reviewState.ts";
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
  const jobs = new JobRunner({ onChange: () => wake() });
  const explainer: Explainer = new Explainer({ jobs, open, reviewDir, cwd: () => projectDir, log: path.join(projectDir, "explainer.log"), silenceTimeoutMs: 200 });
  const settled = () =>
    new Promise<void>((resolve) => {
      wake = () => explainer.pending("01").every((j) => j.status !== "writing") && resolve();
      wake();
    });
  return { roundDir, explainer, jobs, asked, settled, stops: () => stops };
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
  assert.equal(job.id, "s01-how-does-it-restart");
  assert.equal(explainer.pending("01").length, 1);
  await settled();
  assert.deepEqual(seen, ["Reading src/a.ts", "# Restarts\n\nIt ", undefined]);
  assert.match(asked[0], /THE DIFF[^]*THE ASPECT[^]*<question>\nHow does it restart\?\n<\/question>/);
  assert.equal(await readFile(path.join(roundDir, "slices", "s01-how-does-it-restart.md"), "utf8"), "# Restarts\n\n> How does it restart?\n\nIt restarts.\n\n@code src/a.ts:1-90\n");
  assert.deepEqual(explainer.pending("01"), []);
  assert.equal(stops(), 1);
  // The next question is numbered after the saved page, and knows it.
  assert.equal(explainer.ask("01", "And then?").id, "s02-and-then");
  await settled();
  assert.match(asked[1], /<page id="s01-how-does-it-restart">/);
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
  assert.equal(existsSync(path.join(roundDir, "slices")), false);
  fail = false;
  explainer.retry("01", id);
  await settled();
  assert.deepEqual(explainer.pending("01"), []);
  assert.equal(await readFile(path.join(roundDir, "slices", `${id}.md`), "utf8"), "# Why?\n\n> Why?\n\nThe answer.\n");
});

test("an empty reply and a session gone silent are failures", async () => {
  const { explainer, settled } = await setup((text) => (text.includes("<question>\nSilent") ? new Promise(() => {}) : Promise.resolve("# Only a title\n")));
  explainer.ask("01", "Empty?");
  explainer.ask("01", "Silent?");
  await settled();
  assert.deepEqual(explainer.pending("01").map((j) => j.error), ["the page is empty", "the session went silent"]);
});

test("a page being written when the review is finished says so instead of waiting", async () => {
  const { roundDir, explainer, jobs, asked, stops } = await setup(() => new Promise(() => {}));
  explainer.ask("01", "How does it restart?");
  while (asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  jobs.stop("The review was finished.");
  while (stops() === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  const [job] = explainer.pending("01");
  assert.equal(job.status, "failed");
  assert.match(job.error ?? "", /review was finished/);
  assert.equal(existsSync(path.join(roundDir, "slices")), false);
});

test("the slices the agent named are each written once, knowing the others, and keep their numbers", async () => {
  const { roundDir, explainer, asked, settled } = await setup(async (text) => (text.includes('the part "The API"') ? "# Cancelling\n@slice src/api.ts:1-9\n\nThe API part." : "@slice src/ui.tsx\n\nThe UI part."));
  const slices = [
    { id: "s01-the-api", title: "The API", question: "How orders are cancelled." },
    { id: "s02-the-ui", title: "The UI", question: "The cancel button." },
  ];
  await writeFile(path.join(roundDir, "slices.json"), JSON.stringify({ slices }));
  explainer.propose("01");
  assert.deepEqual(explainer.pending("01").map((j) => [j.id, j.title]), [["s01-the-api", "The API"], ["s02-the-ui", "The UI"]]);
  // Named again (the file was touched, a server restarted): nothing is written twice.
  explainer.propose("01");
  await settled();
  assert.equal(asked.length, 2);
  // The two are written at once: which message goes out first is not fixed.
  const api = asked.find((text) => text.includes('the part "The API"')) ?? "";
  assert.match(api, /- The API: How orders are cancelled\. \(yours\)\n- The UI: The cancel button\.\n[^]*<question>\nHow orders are cancelled\.\n<\/question>/);
  assert.equal(await readFile(path.join(roundDir, "slices", "s01-the-api.md"), "utf8"), "# Cancelling\n\n> How orders are cancelled.\n\n@slice src/api.ts:1-9\n\nThe API part.\n");
  // Without a title of its writer's, a slice keeps the one it was named with.
  assert.equal(await readFile(path.join(roundDir, "slices", "s02-the-ui.md"), "utf8"), "# The UI\n\n> The cancel button.\n\n@slice src/ui.tsx\n\nThe UI part.\n");
  explainer.propose("01");
  assert.deepEqual(explainer.pending("01"), []);
  // A slice asked for is numbered after the named ones.
  assert.equal(explainer.ask("01", "And then?").id, "s03-and-then");
  await settled();
});

test("the slices asked for are told before they are written, and those an earlier server left are written", async () => {
  const { roundDir } = await setup(() => new Promise(() => {}));
  const told: AskedSlice[][] = [];
  const reviewDir = path.dirname(roundDir);
  const open = (): AgentSession => ({ ask: async () => "# T\n\nText.", stop: () => {} });
  const opts = { jobs: new JobRunner(), open, reviewDir, cwd: () => reviewDir, log: path.join(reviewDir, "log") };
  const left = { id: "s01-how", round: "01", question: "How?" };
  await mkdir(path.join(roundDir, "slices"), { recursive: true });
  await writeFile(path.join(roundDir, "slices", "s02-done.md"), "# Done\n\nText.");
  const next = new Explainer({ ...opts, asked: [left, { id: "s02-done", round: "01", question: "Done?" }], onAsked: (asked) => told.push(asked) });
  assert.deepEqual(told, [[left]], "the one that is written already is not written again");
  assert.equal(next.ask("01", "Why?").id, "s03-why");
  while (next.pending("01").length > 0) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(told[1].map((a) => a.id), ["s01-how", "s03-why"]);
  assert.deepEqual(told.at(-1), []);
  assert.ok(existsSync(path.join(roundDir, "slices", "s01-how.md")));
});
