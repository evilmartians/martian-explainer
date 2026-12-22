import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { JobRunner } from "../engine/jobs.ts";
import { Answerer } from "./answerer.ts";
import { Comments } from "./comments.ts";
import type { AgentSession } from "./session.ts";

const anchor = { kind: "line", file: "a.txt", side: "new", line: 1 } as const;

/** A review with one round, an answerer on `reply` sessions, and what those sessions were asked. */
async function setup(reply: (text: string, onText: (soFar: string) => void, onActivity: (activity: string) => void) => Promise<string>, silenceTimeoutMs = 200) {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const reviewDir = path.join(projectDir, ".mex", "reviews", "t");
  const roundDir = path.join(reviewDir, "01");
  await mkdir(path.join(roundDir, "aspects"), { recursive: true });
  await writeFile(path.join(roundDir, "diff.patch"), "THE DIFF");
  await writeFile(path.join(roundDir, "aspects", "01.md"), "# What?\nTHE ASPECT");
  const asked: string[][] = [];
  const open = (): AgentSession => {
    const mine: string[] = [];
    asked.push(mine);
    return { ask: (text, onText = () => {}, onActivity = () => {}) => (mine.push(text), reply(text, onText, onActivity)), stop: () => {} };
  };
  const comments = new Comments(roundDir);
  const jobs: JobRunner = new JobRunner({ limits: { answer: 2 }, onChange: (job) => comments.progress(Number(job.subject), job.status === "failed" ? null : job) });
  const answerer = new Answerer({ jobs, open, reviewDir, projectDir, log: path.join(projectDir, "answerer.log"), silenceTimeoutMs });
  answerer.attach(comments, "01");
  const answered = () => new Promise<void>((resolve) => comments.onChange(() => comments.state().threads.every((t) => t.messages.at(-1)?.author === "agent") && resolve()));
  const failures = () => jobs.list("answer", "01").filter((j) => j.status === "failed").map((j) => [Number(j.subject), j.error]);
  /** Until nothing is being answered. */
  const settled = async () => {
    while (jobs.working("answer")) await new Promise((r) => setTimeout(r, 5));
  };
  return { roundDir, comments, asked, answered, answerer, jobs, failures, settled };
}

test("the session gets the review once, then each comment, and its reply becomes the answer", async () => {
  const { comments, asked, answered } = await setup(async (text, onText) => {
    if (text.includes("THE DIFF")) return "ready";
    onText("Because");
    return `Because of ${JSON.parse(text).text}`;
  });
  const drafts: string[] = [];
  comments.onDraft((d) => drafts.push(d.html));
  comments.comment("one", { anchor });
  await answered();
  comments.comment("two", { anchor });
  await answered();
  assert.equal(asked.length, 1);
  assert.match(asked[0][0], /THE DIFF[^]*THE ASPECT/);
  assert.deepEqual(asked[0].slice(1).map((q) => JSON.parse(q).text), ["one", "two"]);
  assert.deepEqual(comments.state().threads.map((t) => t.messages.at(-1)!.text), ["Because of one", "Because of two"]);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(drafts, []); // both were answered before the UI was due an update
});

test("a comment on a logged decision carries the decision in full", async () => {
  const { roundDir, comments, asked, answered } = await setup(async (text) => (text.includes("THE DIFF") ? "ready" : "answer"));
  await writeFile(path.join(roundDir, "review.json"), JSON.stringify({ subject: "s", createdAt: "", branch: "main" }));
  const log = path.join(roundDir, "../../../breadcrumbs");
  await mkdir(log, { recursive: true });
  const entry = { id: "d1", time: "", source: "default", question: "Retry?", answer: "No", reason: "idempotent", alternatives: [{ option: "Three times" }] };
  await writeFile(path.join(log, "main.jsonl"), JSON.stringify(entry) + "\n");
  comments.comment("why not?", { anchor: { kind: "decision", decision: "d1", question: "Retry?", quote: "No" } });
  await answered();
  comments.comment("and this one?", { anchor: { kind: "decision", decision: "gone", question: "Removed?" } });
  await answered();
  const [first, second] = asked[0].slice(1).map((q) => JSON.parse(q));
  assert.deepEqual(first.decision, { source: "default", question: "Retry?", answer: "No", reason: "idempotent", alternatives: [{ option: "Three times" }] });
  assert.deepEqual(first.anchor, { kind: "decision", decision: "d1", question: "Retry?", quote: "No" });
  assert.equal("decision" in second, false);
});

test("what the session does before it writes is shown in the thread", async () => {
  const { comments, answered } = await setup(async (text, _onText, onActivity) => {
    if (text.includes("THE DIFF")) return "ready";
    onActivity("Reading a.txt");
    await new Promise((r) => setTimeout(r, 150));
    return "answer";
  });
  const activities: Array<string | undefined> = [];
  comments.onDraft((d) => activities.push(d.activity));
  comments.comment("one", { anchor });
  await answered();
  assert.deepEqual(activities, ["Reading a.txt"]);
});

test("a round that was written further gets a new session", async () => {
  const { roundDir, comments, asked, answered } = await setup(async (text) => (text.includes("THE DIFF") ? "ready" : "answer"));
  comments.comment("one", { anchor });
  await answered();
  await writeFile(path.join(roundDir, "aspects", "02.md"), "# Why?\nANOTHER ASPECT");
  comments.comment("two", { anchor });
  await answered();
  assert.equal(asked.length, 2);
  assert.match(asked[1][0], /ANOTHER ASPECT/);
});

for (const [name, reply, reason] of [
  ["fails", () => Promise.reject(new Error("boom\nwith details")), "boom"],
  ["goes silent", () => new Promise<string>(() => {}), "the session went silent"],
  ["replies with nothing", () => Promise.resolve(" "), "the answer is empty"],
] as const) {
  test(`when the session ${name}, the comment says so until it is asked for again, and gets a new session then`, async () => {
    let broken = true;
    const { comments, asked, jobs, failures, settled } = await setup(async (q) => (q.includes("THE DIFF") ? "ready" : broken ? reply() : "answer"));
    const one = comments.comment("one", { anchor });
    await settled();
    assert.deepEqual(failures(), [[one.id, reason]]);
    assert.deepEqual(await comments.wait(20), { type: "timeout" }); // the agent in the terminal is not asked instead
    broken = false;
    comments.comment("two", { anchor });
    await settled();
    assert.deepEqual(comments.state().threads.map((t) => t.messages.length), [1, 2]);
    jobs.retry({ kind: "answer", round: "01", subject: String(one.id) });
    await settled();
    assert.deepEqual(comments.state().threads.map((t) => t.messages.at(-1)!.text), ["answer", "answer"]);
    assert.deepEqual(failures(), []);
    // A session that wrote nothing at all still works; one that failed is replaced.
    assert.equal(asked.length, reason === "the answer is empty" ? 1 : 2);
  });
}

test("comments of different threads are answered side by side, those of one thread one after another", async () => {
  const open: Array<{ text: string; done: () => void }> = [];
  const { comments, asked, settled } = await setup((q) => (q.includes("THE DIFF") ? Promise.resolve("ready") : new Promise((resolve) => open.push({ text: JSON.parse(q).text, done: () => resolve("answer") }))), 30_000);
  // Which of two sessions is ready first is not fixed.
  const running = async (...texts: string[]) => {
    const now = () => open.map((o) => o.text).sort();
    for (let i = 0; i < 1_000 && now().join() !== [...texts].sort().join(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(now(), [...texts].sort());
  };
  const finish = (text: string) => open.splice(open.findIndex((o) => o.text === text), 1)[0].done();
  const one = comments.comment("one", { anchor });
  comments.comment("one, again", { threadId: one.id });
  comments.comment("two", { anchor });
  comments.comment("three", { anchor });
  await running("one", "two");
  finish("one");
  await running("two", "one, again");
  finish("two");
  await running("one, again", "three");
  finish("one, again");
  finish("three");
  await settled();
  assert.deepEqual(comments.state().threads.map((t) => t.messages.length), [4, 2, 2]);
  assert.ok(asked.length <= 3);
});

test("a session made ready ahead of the first comment answers it, and one that could not be made ready is tried again", async () => {
  let broken = true;
  const { comments, asked, answered, answerer, settled } = await setup(async (q) => {
    if (broken) throw new Error("could not start claude");
    return q.includes("THE DIFF") ? "ready" : "answer";
  });
  answerer.warm("01");
  while (answerer.working()) await new Promise((r) => setTimeout(r, 5));
  broken = false;
  answerer.warm("01");
  comments.comment("one", { anchor });
  await answered();
  await settled();
  assert.deepEqual(asked.map((a) => a.length), [1, 2]);
});

test("a session that keeps writing is not cut off, however long the answer takes", async () => {
  const { comments, answered } = await setup(async (q, onText) => {
    if (q.includes("THE DIFF")) return "ready";
    for (let i = 1; i <= 5; i++) {
      await new Promise((r) => setTimeout(r, 100));
      onText("word ".repeat(i));
    }
    return "a long answer";
  });
  comments.comment("one", { anchor });
  await answered();
  assert.equal(comments.state().threads[0].messages.at(-1)!.text, "a long answer");
});
