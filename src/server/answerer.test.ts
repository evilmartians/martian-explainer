import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Answerer } from "./answerer.ts";
import { Comments } from "./comments.ts";
import type { AgentSession } from "./session.ts";

const anchor = { kind: "line", file: "a.txt", side: "new", line: 1 } as const;

/** A review with one round, an answerer on `reply` sessions, and what those sessions were asked. */
async function setup(reply: (text: string, onText: (soFar: string) => void, session: number) => Promise<string>) {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const reviewDir = path.join(projectDir, ".mex", "reviews", "t");
  const roundDir = path.join(reviewDir, "01");
  await mkdir(path.join(roundDir, "aspects"), { recursive: true });
  await writeFile(path.join(roundDir, "diff.patch"), "THE DIFF");
  await writeFile(path.join(roundDir, "aspects", "01.md"), "# What?\nTHE ASPECT");
  const asked: string[][] = [];
  const open = (): AgentSession => {
    const mine: string[] = [];
    const session = asked.push(mine) - 1;
    return { ask: (text, onText = () => {}) => (mine.push(text), reply(text, onText, session)), stop: () => {} };
  };
  const answerer = new Answerer({ open, reviewDir, projectDir, log: path.join(projectDir, "answerer.log"), turnTimeoutMs: 200 });
  const comments = new Comments(roundDir);
  answerer.attach(comments, "01");
  const answered = () => new Promise<void>((resolve) => comments.onChange(() => comments.state().threads.every((t) => t.messages.at(-1)?.author === "agent") && resolve()));
  return { roundDir, comments, asked, answered };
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
  comments.comment("two", { anchor });
  await answered();
  assert.equal(asked.length, 1);
  assert.match(asked[0][0], /THE DIFF[^]*THE ASPECT/);
  assert.deepEqual(asked[0].slice(1).map((q) => JSON.parse(q).text), ["one", "two"]);
  assert.deepEqual(comments.state().threads.map((t) => t.messages.at(-1)!.text), ["Because of one", "Because of two"]);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(drafts, []); // both were answered before the UI was due an update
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

for (const [name, reply] of [
  ["fails", () => Promise.reject(new Error("boom"))],
  ["hangs", () => new Promise<string>(() => {})],
  ["replies with nothing", () => Promise.resolve(" ")],
] as const) {
  test(`when the session ${name}, the comment and the later ones go to the agent`, async () => {
    const { comments, asked } = await setup(async (text) => (text.includes("THE DIFF") ? "ready" : reply()));
    comments.comment("one", { anchor });
    comments.comment("two", { anchor });
    assert.equal(((await comments.wait(2_000)) as { text: string }).text, "one");
    assert.equal(((await comments.wait(2_000)) as { text: string }).text, "two");
    comments.comment("three", { anchor });
    assert.equal(((await comments.wait(2_000)) as { text: string }).text, "three");
    assert.equal(asked.length, 1);
  });
}

test("a session that cannot start sends the comments to the agent", async () => {
  const { comments } = await setup(() => Promise.reject(new Error("could not start claude")));
  comments.comment("one", { anchor });
  assert.equal(((await comments.wait(2_000)) as { text: string }).text, "one");
});
