import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GrillComments } from "./comments.ts";

test("a grill's question is a thread from the start; an answer notes the decision and the questions it opens", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const comments = new GrillComments(dir);
  const asked = comments.ask({ title: "Private or shared?", description: "**Recommended:** private" }, "agent");
  assert.deepEqual(asked.anchor, { kind: "grill", title: "Private or shared?" });
  assert.match(asked.grill!.descriptionHtml!, /<strong>Recommended:<\/strong>/);
  assert.deepEqual(await comments.wait(10), { type: "timeout" }, "a question waits for the user, not for the agent");

  comments.comment("Private.", { threadId: asked.id });
  const event = await comments.wait(1_000);
  assert.deepEqual((event as { question?: unknown }).question, { description: "**Recommended:** private", status: "open" });
  assert.deepEqual((event as { others?: unknown }).others, []);
  comments.answer(asked.id, "Private it is.\n\n@answer: Filters are `private`.\n@question: Do admins see them? | It matters for the admin panel. | [low] no | [medium] read-only | Recommended: no, until sharing exists\n@question: Private or shared?");
  const [first, second, ...rest] = comments.state().threads;
  assert.equal(first.messages.at(-1)!.text, "Private it is.");
  assert.equal(first.grill!.answer, "Filters are `private`.");
  assert.equal(first.grill!.answerHtml, "Filters are <code>private</code>.");
  assert.deepEqual(second.anchor, { kind: "grill", title: "Do admins see them?" });
  assert.equal(second.grill!.description, "It matters for the admin panel.\n\n- [low] no\n- [medium] read-only\n\n**Recommended:** no, until sharing exists");
  assert.match(second.grill!.descriptionHtml!, /<ul>\s*<li>no<\/li>\s*<li>read-only <span class="grill-complexity">.*<\/span><\/li>\s*<\/ul>/);
  assert.equal(second.grill!.by, "agent");
  assert.equal(rest.length, 0, "a question that is on the list is not asked again");

  // The decision is changed or taken back by a later answer; an answer without the line leaves it.
  comments.answer(asked.id, "Still private.");
  assert.equal(comments.state().threads[0].grill!.answer, "Filters are `private`.");
  comments.answer(asked.id, "Open again.\n\n@answer: none");
  assert.equal(comments.state().threads[0].grill!.answer, undefined);
  assert.equal(new GrillComments(dir).state().threads.length, 2, "saved with the threads");

  // A saved question is rendered anew when the grill is opened.
  const file = path.join(dir, "threads.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  saved.threads[0].grill.descriptionHtml = "<p>old</p>";
  await writeFile(file, JSON.stringify(saved));
  assert.match(new GrillComments(dir).state().threads[0].grill!.descriptionHtml!, /<strong>Recommended:<\/strong> private/);
});

test("agreeing notes the recommendation as the answer and says so in the chat, for the agent to look at the other questions", async () => {
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const asked = comments.ask({ title: "Private or shared?", description: "It matters.\n\n- private\n- shared\n\n**Recommended:** private,\nas the task says.\n\nMore." }, "agent");
  const plain = comments.ask({ title: "A limit?" }, "user");
  const agreed = comments.agree(asked.id);
  assert.equal(agreed.grill!.answer, "private, as the task says.");
  const event = (await comments.wait(1_000)) as { type: string; id: number; text: string; question: { answer?: string } };
  assert.deepEqual([event.type, event.id, event.text, event.question.answer], ["comment", asked.id, "I agree with the recommendation.", "private, as the task says."]);
  assert.throws(() => comments.agree(plain.id), /no recommendation/);
  assert.throws(() => comments.agree(asked.id), /not open any more/, "a second click does not say it twice");
  assert.equal(comments.state().threads[0].messages.length, 1);
});

test("nothing about the questions is changed once the grill is finished", async () => {
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const asked = comments.ask({ title: "Private or shared?", description: "**Recommended:** private" }, "agent");
  comments.finish();
  assert.throws(() => comments.agree(asked.id), /finished/);
  assert.throws(() => comments.reopen(asked.id), /finished/);
  assert.throws(() => comments.ask({ title: "One more?" }, "user"), /finished/);
  assert.throws(() => comments.setAnswers({ [asked.id]: "shared" }), /finished/);
  // A reply that comes after is shown without its notes, and notes nothing.
  comments.answer(asked.id, "Private then.\n\n@answer: private\n@question: One more? | Why.");
  const [thread, ...rest] = comments.state().threads;
  assert.equal(thread.messages.at(-1)!.text, "Private then.");
  assert.equal(thread.grill!.answer, undefined);
  assert.equal(rest.length, 0);
});

test("a question another answer made irrelevant is told as such in its own chat, and \"Find more\" goes out with the list as it is then", async () => {
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const sharing = comments.ask({ title: "Sharing?" }, "agent");
  const invites = comments.ask({ title: "Who invites?" }, "agent");
  comments.answer(invites.id, "Admins.\n\n@answer: Admins invite.");
  comments.answer(sharing.id, `Off.\n\n@answer: No sharing.\n@irrelevant ${invites.id}: nothing is shared`);
  comments.findMore();
  comments.comment("And later?", { threadId: invites.id });
  const more = (await comments.wait(1_000)) as { type: string; questions: Array<{ status: string }> };
  assert.equal(more.type, "more");
  assert.deepEqual(more.questions.map((q) => q.status), ["answered", "irrelevant"]);
  const event = (await comments.wait(1_000)) as { question: Record<string, unknown> };
  assert.deepEqual(event.question, { description: undefined, status: "irrelevant", reason: "nothing is shared" });
});

test("a comment goes out with its question and the others as they are then, not as they were when it was written", async () => {
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const first = comments.ask({ title: "Sharing?" }, "agent");
  const second = comments.ask({ title: "A limit?" }, "agent");
  comments.comment("Fifty?", { threadId: second.id });
  comments.answer(first.id, `Off.\n\n@answer: No sharing.\n@note ${second.id}: only the owner's limit is left`);
  const event = (await comments.wait(1_000)) as { question: { context?: string[] }; others: Array<{ status: string }> };
  assert.deepEqual(event.question.context, ["only the owner's limit is left"]);
  assert.equal(event.others[0].status, "answered");
});

test("a question saved as skipped is taken up again by answering it, and finishing reports every question", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const old = new GrillComments(dir);
  const [a, b, c] = ["A?", "B?", "C?"].map((title) => old.ask({ title }, "user"));
  // Only a grill of an earlier version has such questions.
  const file = path.join(dir, "threads.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  for (const i of [0, 1]) saved.threads[i].grill.skipped = true;
  await writeFile(file, JSON.stringify(saved));
  const comments = new GrillComments(dir);
  comments.answer(b.id, "Done.\n\n@answer: Yes");
  assert.equal(comments.state().threads[1].grill!.skipped, undefined);
  assert.throws(() => comments.reopen(99), /no question 99/);
  // The finish dialog's edits: C is answered there, B's answer is emptied.
  comments.setAnswers({ [c.id]: " No ", [b.id]: "  " });
  comments.finish("Plan it.");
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
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const a = comments.ask({ title: "A?" }, "agent");
  comments.answer(a.id, "Ok.\n\n@answer: Yes");
  comments.answerWith(() => assert.fail("it is not the answerer's to take"));
  comments.findMore();
  comments.findMore(); // asked once at a time
  assert.equal(comments.state().findingMore, "asked");
  const event = await comments.wait(1_000);
  assert.deepEqual(event, { type: "more", questions: [{ id: a.id, title: "A?", status: "answered", answer: "Yes" }] });
  assert.equal(comments.state().findingMore, "taken", "the agent is looking");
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
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const [a, b, c] = ["Share filters?", "Who may share?", "Share by link?"].map((title) => comments.ask({ title }, "agent"));
  comments.answer(b.id, "Ok.\n\n@answer: Owners");
  comments.comment("No sharing.", { threadId: a.id });
  const event = (await comments.wait(1_000)) as { others?: unknown };
  assert.deepEqual(event.others, [
    { id: b.id, title: "Who may share?", status: "answered", answer: "Owners" },
    { id: c.id, title: "Share by link?", status: "open" },
  ]);
  comments.answer(a.id, `No sharing.\n\n@answer: No sharing\n@irrelevant ${b.id}: nothing is shared\n@irrelevant ${c.id}: nothing is shared\n@irrelevant ${a.id}: itself\n@irrelevant 99: gone`);
  const state = () => comments.state().threads.map((t) => t.grill!.irrelevant);
  assert.deepEqual(state(), [undefined, { reason: "nothing is shared", by: a.id }, { reason: "nothing is shared", by: a.id }]);

  comments.reopen(b.id); // "Take up again"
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
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const [a, b, c] = ["Private?", "Limit?", "Admins?"].map((title) => comments.ask({ title }, "agent"));
  comments.answer(a.id, `Ok.\n\n@answer: Private\n@note ${b.id}: Partly answered: only a per-owner limit is left\n@note ${c.id}: The \`read-only\` option is out\n@irrelevant ${c.id}: no admin view\n@note ${a.id}: itself`);
  comments.answer(b.id, `Ok.\n\n@answer: 50\n@note ${c.id}: Admins have the same limit`);
  const context = () => comments.state().threads.map((t) => t.grill!.context?.map((n) => [n.text, n.by]));
  assert.deepEqual(context(), [undefined, [["Partly answered: only a per-owner limit is left", a.id]], [["The `read-only` option is out", a.id], ["Admins have the same limit", b.id]]]);
  assert.equal(comments.state().threads[2].grill!.context![0].html, "The <code>read-only</code> option is out");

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
  assert.equal(comments.state().threads[2].grill!.irrelevant, undefined, "what it made irrelevant is back too");
});

test("a decision that adds much complexity carries a warning, until the decision changes", async () => {
  const comments = new GrillComments(await mkdtemp(path.join(tmpdir(), "mex-")));
  const { id } = comments.ask({ title: "Private or shared?", description: "**Recommended:** shared" }, "agent");
  const grill = () => comments.state().threads[0].grill!;
  comments.answer(id, "It depends.\n\n@complexity: needs an ACL");
  assert.equal(grill().complexity, undefined, "nothing is decided yet");

  // "Accept recommendation" notes the answer at once; the reply to it brings the warning without an `@answer` of its own.
  comments.agree(id);
  comments.answer(id, "Shared it is.\n\n@complexity: needs an `acl` table; private filters would not");
  assert.deepEqual(grill().complexity, { level: "high", text: "needs an `acl` table; private filters would not", html: "needs an <code>acl</code> table; private filters would not" });
  comments.answer(id, "Anything else?");
  comments.setAnswers({ [id]: "shared" });
  assert.ok(grill().complexity, "kept while the answer is the same");
  comments.setAnswers({ [id]: "Shared with the team" });
  assert.equal(grill().complexity, undefined, "gone when the user edits the answer: it was about another one");
  comments.answer(id, "Still.\n\n@complexity: needs an ACL");
  comments.setAnswers({ [id]: "" });
  assert.equal(grill().complexity, undefined, "gone with the answer");
  comments.answer(id, "Shared.\n\n@answer: Shared\n@complexity: needs an ACL");

  comments.answer(id, "Private, then.\n\n@answer: Private");
  assert.equal(grill().complexity, undefined);
  comments.answer(id, "Shared again.\n\n@answer: Shared\n@complexity: needs an ACL");
  comments.answer(id, "It exists already.\n\n@complexity: [medium: a second list]");
  assert.equal(grill().complexity?.level, "medium");
  comments.answer(id, "Not even that.\n\n@complexity: none");
  assert.equal(grill().complexity, undefined);
  comments.answer(id, "It does not.\n\n@complexity: needs an ACL");
  comments.finish();
  let event = await comments.wait(1_000);
  while (event.type === "comment") event = await comments.wait(1_000);
  assert.equal(event.type === "finished" && event.questions?.[0].complexity, "high: needs an ACL");
});

test("a request for more questions survives a restart, taken by the agent or not", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const asked = new GrillComments(dir, { more: "asked" });
  assert.equal((await asked.wait(50)).type, "more");
  const taken = new GrillComments(dir, { more: "taken" });
  assert.equal(taken.state().findingMore, "taken");
  assert.equal((await taken.wait(50)).type, "timeout");
  assert.equal(taken.state().findingMore, undefined);
});

test("a question the user adds is explained like the agent's own, also after a restart; the user's words stay", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const taken: number[] = [];
  const before = new GrillComments(dir);
  const theirs = before.ask({ title: "A limit?" }, "agent");
  const mine = before.ask({ title: "Who can rename?", description: "Only the owner?" }, "user");
  const comments = new GrillComments(dir);
  comments.explainWith((id) => taken.push(id));
  assert.deepEqual(taken, [mine.id], "left without an explanation by the server before");
  const next = comments.ask({ title: "And delete?" }, "user");
  comments.ask({ title: "Sharing?" }, "agent");
  assert.deepEqual(taken, [mine.id, next.id], "the agent's own questions come explained");
  comments.answer(theirs.id, `Ok.\n\n@answer: 50`);
  assert.deepEqual(comments.toExplain(mine.id).explain, { id: mine.id, title: "Who can rename?", description: "Only the owner?", status: "open" });
  assert.equal(comments.toExplain(mine.id).others![0].answer, "50", "told how the others are now");

  assert.throws(() => comments.explain(mine.id, "Why.\n\n- [hard] Admins"), /marker/);
  assert.throws(() => comments.explain(mine.id, "# Who can rename?"), /empty/);
  assert.throws(() => comments.explain(mine.id, "Which filters do you mean?"), /recommends nothing/);
  comments.explain(mine.id, "# Who can rename?\n\nWhy.\n\n- [low, recommended: Follows deletion.] The owner\n- [high: Needs roles.] Admins\n\n@note 1: Partly answered");
  const { grill } = comments.state().threads[1];
  assert.equal(grill!.description, "Only the owner?\n\nWhy.\n\n- [low, recommended: Follows deletion.] The owner\n- [high: Needs roles.] Admins");
  assert.equal(grill!.unexplained, undefined);
  assert.equal(comments.agree(mine.id).grill!.answer, "The owner. Follows deletion.");

  comments.finish();
  assert.throws(() => comments.explain(next.id, "Late."), /finished/);
  new GrillComments(dir, { finished: true }).explainWith(() => assert.fail("nobody waits for it any more"));
});

test("a question decided before it is explained gets no options, unless it is open again", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const taken: number[] = [];
  const comments = new GrillComments(dir);
  comments.explainWith((id) => taken.push(id));
  const { id } = comments.ask({ title: "Who can rename?" }, "user");
  comments.setAnswers({ [id]: "The owner" });
  comments.explain(id, "**Recommended:** everyone");
  assert.equal(comments.state().threads[0].grill!.description, undefined);
  new GrillComments(dir).explainWith(() => assert.fail("it is decided"));
  assert.deepEqual(taken, [id]);

  comments.setAnswers({ [id]: "" });
  assert.deepEqual(taken, [id, id], "open again");
  comments.explain(id, "**Recommended:** everyone");
  assert.equal(comments.state().threads[0].grill!.description, "**Recommended:** everyone");
  comments.reopen(id);
  assert.deepEqual(taken, [id, id], "explained once");
});
