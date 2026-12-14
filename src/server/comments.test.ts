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

test("an answer's `@change` lines are kept out of the thread and noted as the changes it asks for", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  const { id } = comments.comment("rename it to bar", { anchor });
  await comments.wait(1_000);
  let thread = comments.answer(id, "It would be `bar` everywhere; noted.\n\n@change: Rename `foo` to `bar` in a.txt.");
  assert.equal(thread.messages.at(-1)!.text, "It would be `bar` everywhere; noted.");
  assert.deepEqual(thread.changes, [{ id: 1, text: "Rename `foo` to `bar` in a.txt." }]);
  assert.deepEqual(new Comments(dir).state().threads[0].changes, thread.changes);

  // The next comment tells what is noted, and an answer without the lines leaves it.
  comments.comment("and why was it foo?", { threadId: id });
  assert.deepEqual(((await comments.wait(1_000)) as { changes?: unknown }).changes, thread.changes);
  assert.deepEqual(comments.answer(id, "A leftover.").changes, [{ id: 1, text: "Rename `foo` to `bar` in a.txt." }]);

  // More is asked for in the same thread: each change is its own, reworded or taken back by its number.
  comments.comment("make it baz, add a test, and drop the comment above", { threadId: id });
  thread = comments.answer(id, "All three noted.\n\n@change 1: Rename `foo` to `baz` in a.txt.\n@change: Add a test for `baz`.\n\n@change: Drop the comment above `baz`.");
  assert.equal(thread.messages.at(-1)!.text, "All three noted.");
  assert.deepEqual(thread.changes, [
    { id: 1, text: "Rename `foo` to `baz` in a.txt." },
    { id: 2, text: "Add a test for `baz`." },
    { id: 3, text: "Drop the comment above `baz`." },
  ]);
  comments.comment("no test after all", { threadId: id });
  thread = comments.answer(id, "Taken back.\n@change 2: none");
  assert.deepEqual(thread.changes?.map((c) => c.id), [1, 3]);
  comments.comment("and forget the rest", { threadId: id });
  assert.equal(comments.answer(id, "Done.\n@change 1: none\n@change 3: none").changes, undefined);
});

test("an answer being written is shown without its `@change` lines", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  comments.answerWith(() => {});
  const { id } = comments.comment("rename it", { anchor });
  const drafts: string[] = [];
  comments.onDraft((d) => drafts.push(d.html.trim()));
  for (const soFar of ["Noted.\n\n@ch", "Noted.\n\n@change: Rename it.\n@change 2: no"]) {
    comments.draft(id, soFar);
    await new Promise((r) => setTimeout(r, 120));
  }
  assert.deepEqual(drafts, ["<p>Noted.</p>", "<p>Noted.</p>"]);
});

test("finishing tells the agent what the threads asked for, to compare with the note", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const { id } = comments.comment("rename it and add a test", { anchor });
  await comments.wait(1_000);
  comments.answer(id, "Noted.\n@change: Rename it.\n@change: Add a test.");
  comments.finish("Rename it.");
  assert.deepEqual(await comments.wait(1_000), { type: "finished", note: "Rename it.", changes: [{ thread: id, text: "Rename it." }, { thread: id, text: "Add a test." }] });
});

test("a grill's question is a thread from the start; an answer notes the decision and the questions it opens", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new Comments(dir);
  const asked = comments.ask({ title: "Private or shared?", description: "**Recommended:** private" }, "agent");
  assert.deepEqual(asked.anchor, { kind: "question", title: "Private or shared?" });
  assert.match(asked.question!.descriptionHtml!, /<strong>Recommended:<\/strong>/);
  assert.deepEqual(await comments.wait(10), { type: "timeout" }, "a question waits for the user, not for the agent");

  comments.comment("Private.", { threadId: asked.id });
  const event = await comments.wait(1_000);
  assert.deepEqual((event as { question?: unknown }).question, { description: "**Recommended:** private", answer: undefined });
  assert.deepEqual((event as { others?: unknown }).others, []);
  comments.answer(asked.id, "Private it is.\n\n@answer: Filters are `private`.\n@question: Do admins see them? | It matters for the admin panel. | no | read-only | Recommended: no, until sharing exists\n@question: Private or shared?");
  const [first, second, ...rest] = comments.state().threads;
  assert.equal(first.messages.at(-1)!.text, "Private it is.");
  assert.equal(first.question!.answer, "Filters are `private`.");
  assert.equal(first.question!.answerHtml, "Filters are <code>private</code>.");
  assert.deepEqual(second.anchor, { kind: "question", title: "Do admins see them?" });
  assert.equal(second.question!.description, "It matters for the admin panel.\n\n- no\n- read-only\n\n**Recommended:** no, until sharing exists");
  assert.match(second.question!.descriptionHtml!, /<ul>\s*<li>no<\/li>\s*<li>read-only<\/li>\s*<\/ul>/);
  assert.equal(second.question!.by, "agent");
  assert.equal(rest.length, 0, "a question that is on the list is not asked again");

  // The decision is changed or taken back by a later answer; an answer without the line leaves it.
  comments.answer(asked.id, "Still private.");
  assert.equal(comments.state().threads[0].question!.answer, "Filters are `private`.");
  comments.answer(asked.id, "Open again.\n\n@answer: none");
  assert.equal(comments.state().threads[0].question!.answer, undefined);
  assert.equal(new Comments(dir).state().threads.length, 2, "saved with the threads");
});

test("agreeing notes the recommendation as the answer and says so in the chat, for the agent to look at the other questions", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const asked = comments.ask({ title: "Private or shared?", description: "It matters.\n\n- private\n- shared\n\n**Recommended:** private,\nas the task says.\n\nMore." }, "agent");
  const plain = comments.ask({ title: "A limit?" }, "user");
  comments.skip(asked.id, true);
  const agreed = comments.agree(asked.id);
  assert.equal(agreed.question!.answer, "private, as the task says.");
  assert.equal(agreed.question!.skipped, undefined);
  const event = (await comments.wait(1_000)) as { type: string; id: number; text: string; question: { answer?: string } };
  assert.deepEqual([event.type, event.id, event.text, event.question.answer], ["comment", asked.id, "I agree with the recommendation.", "private, as the task says."]);
  assert.throws(() => comments.agree(plain.id), /no recommendation/);
});

test("a skipped question is taken up again by answering it, and finishing reports every question", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const [a, b, c] = ["A?", "B?", "C?"].map((title) => comments.ask({ title }, "user"));
  comments.skip(a.id, true);
  comments.skip(b.id, true);
  comments.answer(b.id, "Done.\n\n@answer: Yes");
  assert.equal(comments.state().threads[1].question!.skipped, undefined);
  assert.throws(() => comments.skip(99, true), /no question 99/);
  // The finish dialog's edits: C is answered there, B's answer is emptied.
  comments.finish("Plan it.", { [c.id]: " No ", [b.id]: "  " });
  assert.deepEqual(await comments.wait(1_000), {
    type: "finished",
    note: "Plan it.",
    questions: [
      { id: a.id, title: "A?", status: "skipped" },
      { id: b.id, title: "B?", status: "open" },
      { id: c.id, title: "C?", status: "answered", answer: "No" },
    ],
  });
});

test("\"Find more questions\" reaches the agent with the list so far, and is over when the agent waits again", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const a = comments.ask({ title: "A?" }, "agent");
  comments.answer(a.id, "Ok.\n\n@answer: Yes");
  comments.answerWith(() => assert.fail("it is not the answerer's to take"));
  comments.findMore();
  comments.findMore(); // asked once at a time
  assert.equal(comments.state().findingMore, true);
  const event = await comments.wait(1_000);
  assert.deepEqual(event, { type: "more", questions: [{ id: a.id, title: "A?", status: "answered", answer: "Yes" }] });
  assert.equal(comments.state().findingMore, true, "the agent is looking");
  comments.undeliver(event);
  assert.deepEqual(await comments.wait(1_000), event, "an event that was not delivered is handed out again");
  assert.deepEqual(await comments.wait(10), { type: "timeout" });
  assert.equal(comments.state().findingMore, undefined, "the agent is back");

  // Finishing takes a request nobody has picked up off the queue.
  comments.findMore();
  comments.finish();
  assert.equal((await comments.wait(1_000)).type, "finished");
  assert.equal(comments.state().findingMore, undefined);
});

test("an answer may make other questions irrelevant; taking one up again or answering it brings it back", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const [a, b, c] = ["Share filters?", "Who may share?", "Share by link?"].map((title) => comments.ask({ title }, "agent"));
  comments.answer(b.id, "Ok.\n\n@answer: Owners");
  comments.comment("No sharing.", { threadId: a.id });
  const event = (await comments.wait(1_000)) as { others?: unknown };
  assert.deepEqual(event.others, [
    { id: b.id, title: "Who may share?", status: "answered", answer: "Owners" },
    { id: c.id, title: "Share by link?", status: "open" },
  ]);
  comments.answer(a.id, `No sharing.\n\n@answer: No sharing\n@irrelevant ${b.id}: nothing is shared\n@irrelevant ${c.id}: nothing is shared\n@irrelevant ${a.id}: itself\n@irrelevant 99: gone`);
  const state = () => comments.state().threads.map((t) => t.question!.irrelevant);
  assert.deepEqual(state(), [undefined, { reason: "nothing is shared", by: a.id }, { reason: "nothing is shared", by: a.id }]);

  comments.skip(b.id, false); // "Take up again"
  comments.answer(c.id, "Ok.\n\n@answer: Yes, by link");
  assert.deepEqual(state(), [undefined, undefined, undefined]);
  comments.answer(a.id, `Marked again.\n\n@irrelevant ${c.id}: nothing is shared`);
  comments.answer(a.id, `Back.\n\n@irrelevant ${c.id}: none`);
  assert.deepEqual(state(), [undefined, undefined, undefined]);

  comments.answer(a.id, `Again.\n\n@irrelevant ${b.id}: nothing is shared`);
  comments.finish();
  assert.deepEqual(((await comments.wait(1_000)) as { questions: unknown[] }).questions[1], { id: b.id, title: "Who may share?", status: "irrelevant", reason: "nothing is shared" });
});

test("an answer leaves notes on the questions it bears on; they go with the decision when it is taken back", async () => {
  const comments = new Comments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const [a, b, c] = ["Private?", "Limit?", "Admins?"].map((title) => comments.ask({ title }, "agent"));
  comments.answer(a.id, `Ok.\n\n@answer: Private\n@note ${b.id}: Partly answered: only a per-owner limit is left\n@note ${c.id}: The \`read-only\` option is out\n@irrelevant ${c.id}: no admin view\n@note ${a.id}: itself`);
  comments.answer(b.id, `Ok.\n\n@answer: 50\n@note ${c.id}: Admins have the same limit`);
  const context = () => comments.state().threads.map((t) => t.question!.context?.map((n) => [n.text, n.by]));
  assert.deepEqual(context(), [undefined, [["Partly answered: only a per-owner limit is left", a.id]], [["The `read-only` option is out", a.id], ["Admins have the same limit", b.id]]]);
  assert.equal(comments.state().threads[2].question!.context![0].html, "The <code>read-only</code> option is out");

  // The agent that discusses a question is told its notes, and those of the others.
  comments.comment("And admins?", { threadId: c.id });
  const event = (await comments.wait(1_000)) as { question?: { context?: string[] }; others?: Array<{ context?: string[] }> };
  assert.deepEqual(event.question!.context, ["The `read-only` option is out", "Admins have the same limit"]);
  assert.deepEqual(event.others!.map((o) => o.context), [undefined, ["Partly answered: only a per-owner limit is left"]]);

  // A later note of the same question replaces its earlier one; `none` takes it back.
  comments.answer(a.id, `Changed.\n\n@answer: Shared\n@note ${b.id}: The limit is per team now\n@note ${c.id}: none`);
  assert.deepEqual(context(), [undefined, [["The limit is per team now", a.id]], [["Admins have the same limit", b.id]]]);
  comments.answer(a.id, "Open again.\n\n@answer: none");
  assert.deepEqual(context(), [undefined, undefined, [["Admins have the same limit", b.id]]]);
  assert.equal(comments.state().threads[2].question!.irrelevant, undefined, "what it made irrelevant is back too");
});
