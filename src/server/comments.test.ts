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

test("with an answerer, comments go to it and the agent still gets the finish", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.comment("asked before", { anchor });
  const taken: string[] = [];
  comments.answerWith((e) => taken.push(e.text));
  comments.comment("asked after", { anchor });
  comments.finish();
  assert.deepEqual(taken, ["asked before", "asked after"]);
  assert.equal(comments.agentConnected(), true);
  assert.deepEqual([comments.agentWaiting(), comments.waitedAt()], [false, 0], "the answerer answers, but the agent is still writing the aspects");
  assert.deepEqual(await comments.wait(1_000), { type: "finished" });
  assert.equal(comments.agentWaiting(), true);
});

test("a comment the answerer hands back reaches the agent, and the page is told why until it is answered", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const taken: string[] = [];
  comments.answerWith((e) => (e.text === "first" ? comments.handBack(e, "no login") : taken.push(e.text)));
  const thread = comments.comment("first", { anchor });
  comments.comment("second", { anchor });
  assert.deepEqual(taken, ["second"]);
  assert.deepEqual(comments.state().unstreamed, { [thread.id]: "no login" });
  assert.equal(((await comments.wait(1_000)) as { text: string }).text, "first");
  comments.answer(thread.id, "answer");
  assert.equal(comments.state().unstreamed, undefined);
});

test("once the answerer has stopped answering, comments reach the agent and the page is told why", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => assert.fail("not for the answerer"));
  comments.stopAnswering("no login");
  comments.comment("first", { anchor });
  assert.equal(comments.agentConnected(), false);
  assert.equal(comments.state().streamingOff, "no login");
  assert.equal(((await comments.wait(1_000)) as { text: string }).text, "first");
});

test("a draft reaches the UI rendered, with the comment it answers, and not after the answer", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => {});
  const thread = comments.comment("why?", { anchor });
  const drafts: unknown[] = [];
  comments.onDraft((d) => drafts.push(d));
  comments.draft(thread.id, "Be");
  comments.draft(thread.id, "Because of `x`");
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(drafts, [{ thread: thread.id, question: thread.messages[0].id, html: "<p>Because of <code>x</code></p>\n" }]);
  comments.draft(thread.id, "Because of `x`.");
  comments.answer(thread.id, "Because of `x`.");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(drafts.length, 1);
});

test("until the answer has words, the UI is told what the answerer is doing", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => {});
  const thread = comments.comment("why?", { anchor });
  const drafts: Array<{ html: string; activity?: string }> = [];
  comments.onDraft(({ html, activity }) => drafts.push({ html, ...(activity ? { activity } : {}) }));
  const told = () => new Promise((r) => setTimeout(r, 150));
  comments.activity(thread.id, "Reading a.txt");
  await told();
  comments.draft(thread.id, ""); // a new response after the tool call
  await told();
  comments.draft(thread.id, "Because");
  await told();
  assert.deepEqual(drafts, [{ html: "", activity: "Reading a.txt" }, { html: "", activity: "Reading a.txt" }, { html: "<p>Because</p>\n" }]);
});
