import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { splitReviewUrl } from "../core/urls.ts";
import { OpenReview } from "./openReview.ts";

async function reviewDir(name: string): Promise<string> {
  const dir = path.join(await mkdtemp(path.join(tmpdir(), "mex-")), ".mex", "reviews", name);
  await mkdir(path.join(dir, "01"), { recursive: true });
  await writeFile(path.join(dir, "01", "review.json"), JSON.stringify({ subject: name, createdAt: "" }));
  await writeFile(path.join(dir, "01", "diff.patch"), "");
  return dir;
}

const servers: http.Server[] = [];
afterEach(() => servers.splice(0).forEach((s) => (s.closeAllConnections(), s.close())));

/** The review behind a server of its own, and `call`, which sends a request to it. */
async function serve(review: OpenReview) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    if ((await review.handle(req, res, url, url.pathname)) === false) res.writeHead(404).end("{}");
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const call = async (route: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${port}/${route}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })).json();
  return { call, stop: () => (server.closeAllConnections(), server.close()) };
}

test("two open reviews do not see each other's comments, nor the end of the other", async () => {
  const reviews = [new OpenReview({ reviewDir: await reviewDir("a") }), new OpenReview({ reviewDir: await reviewDir("b") })];
  const [a, b] = await Promise.all(reviews.map(serve));
  await a.call("threads", { anchor: { kind: "file", file: "a.ts" }, text: "only here" });
  await a.call("finish", {});
  assert.equal((await a.call("wait?timeout=50")).type, "comment");
  assert.equal((await a.call("wait?timeout=50")).type, "finished");
  assert.deepEqual(await b.call("wait?timeout=50"), { type: "timeout" });
  const state = await b.call("threads");
  assert.deepEqual([state.threads, state.finished], [[], false]);
  reviews.forEach((r) => r.close());
  [a, b].forEach((s) => s.stop());
});

test("two reviews work side by side in one process, each with its own files, waits and pages", async () => {
  const dirs = [await reviewDir("a"), await reviewDir("b")];
  const open = new Map(dirs.map((dir) => [path.basename(dir), new OpenReview({ reviewDir: dir })]));
  // One server that finds the review by its address, as one with many reviews does.
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const { review, rest } = splitReviewUrl("/api/reviews/", url.pathname)!;
    if ((await open.get(review)!.handle(req, res, url, rest)) === false) res.writeHead(404).end("{}");
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const call = async (review: string, route: string, body?: unknown) => {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/reviews/${review}/${route}`;
    return (await fetch(url, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })).json();
  };
  const both = <T>(what: (review: string) => Promise<T>) => Promise.all(["a", "b"].map(what));

  // Both agents wait at once, and each gets the comments of its own review, under the same thread id.
  const waiting = both((r) => call(r, "wait?timeout=60000"));
  while (!(await both((r) => call(r, "threads"))).every((s) => s.agentConnected)) await new Promise((r) => setTimeout(r, 10));
  await both((r) => call(r, "threads", { anchor: { kind: "file", file: "a.ts" }, text: `to ${r}` }));
  assert.deepEqual((await waiting).map((e) => [e.id, e.text]), [[1, "to a"], [1, "to b"]]);
  await both((r) => call(r, "threads/1/answer", { text: `from ${r}` }));

  // One is finished and closed; the other goes on.
  await call("a", "finish", { note: "Done." });
  open.get("a")!.close();
  await call("b", "threads/1/messages", { text: "and now?" });
  assert.equal((await call("b", "wait?timeout=50")).text, "and now?");
  const saved = dirs.map((dir) => JSON.parse(readFileSync(path.join(dir, "01", "threads.json"), "utf8")).threads[0].messages.map((m: { text: string }) => m.text));
  assert.deepEqual(saved, [["to a", "from a"], ["to b", "from b", "and now?"]]);
  assert.deepEqual([...open.values()].map((r) => r.finished()), [true, false]);
  open.get("b")!.close();
});

test("closing a review answers the `mex wait` that waits on it", async () => {
  const review = new OpenReview({ reviewDir: await reviewDir("a") });
  const { call, stop } = await serve(review);
  const waiting = call("wait?timeout=60000");
  while (!(await call("threads")).agentConnected) await new Promise((r) => setTimeout(r, 10));
  review.close();
  assert.deepEqual(await waiting, { type: "timeout" });
  stop();
});

test("an open review holds no watch on its files, and a closed one no timer", async () => {
  const dir = await reviewDir("a");
  // Unref'd timers are not in this list; a watch is.
  const running = () => process.getActiveResourcesInfo().filter((r) => /FSEvent|Timeout/.test(r)).length;
  const before = running();
  const review = new OpenReview({ reviewDir: dir });
  assert.equal(running(), before);
  review.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(running(), before);
});

/** A review whose server was killed: nothing of it was closed or told, a new one is made from the files. */
const afterKill = (dir: string) => new OpenReview({ reviewDir: dir });

test("a finished review is finished after a restart, and gives the agent its event as often as it asks", async () => {
  const dir = await reviewDir("a");
  const first = new OpenReview({ reviewDir: dir, openedBy: {} });
  const a = await serve(first);
  await a.call("finish", { note: "Rename it." });

  const second = afterKill(dir);
  const b = await serve(second);
  assert.deepEqual([(await b.call("threads")).finished, (await b.call("threads")).finishTaken], [true, false]);
  assert.deepEqual(await b.call("wait?timeout=50"), { type: "finished", note: "Rename it." });
  assert.deepEqual(await b.call("wait?timeout=50"), { type: "finished", note: "Rename it." });

  const third = afterKill(dir);
  const c = await serve(third);
  assert.equal((await c.call("threads")).finishTaken, true);
  // Opened by somebody, on the running server or a new one, it goes on.
  await c.call("open", {});
  assert.deepEqual(await c.call("wait?timeout=50"), { type: "timeout" });
  await c.call("finish", {});
  const fourth = new OpenReview({ reviewDir: dir, openedBy: {} });
  const d = await serve(fourth);
  assert.equal((await d.call("threads")).finished, false);
  [first, second, third, fourth].forEach((r) => r.close());
  [a, b, c, d].forEach((s) => s.stop());
});

test("a comment without an answer goes to the agent after a restart", async () => {
  const dir = await reviewDir("a");
  const first = new OpenReview({ reviewDir: dir });
  const a = await serve(first);
  await a.call("threads", { anchor: { kind: "file", file: "a.ts" }, text: "why?" });
  assert.equal((await a.call("wait?timeout=50")).text, "why?");
  const second = afterKill(dir);
  const b = await serve(second);
  assert.equal((await b.call("wait?timeout=50")).text, "why?");
  [first, second].forEach((r) => r.close());
  [a, b].forEach((s) => s.stop());
});

test("a damaged state file does not keep the review from opening", async () => {
  const dir = await reviewDir("a");
  await writeFile(path.join(dir, "state.json"), "{");
  const review = new OpenReview({ reviewDir: dir });
  const { call, stop } = await serve(review);
  assert.equal((await call("threads")).finished, false);
  review.close();
  stop();
});
