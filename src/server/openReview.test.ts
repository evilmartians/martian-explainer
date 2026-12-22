import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { OpenReview } from "./openReview.ts";

async function reviewDir(name: string): Promise<string> {
  const dir = path.join(await mkdtemp(path.join(tmpdir(), "mex-")), ".mex", "reviews", name);
  await mkdir(path.join(dir, "01"), { recursive: true });
  await writeFile(path.join(dir, "01", "review.json"), JSON.stringify({ subject: name, createdAt: "" }));
  await writeFile(path.join(dir, "01", "diff.patch"), "");
  return dir;
}

/** The review behind a server of its own, and `call`, which sends a request to it. */
async function serve(review: OpenReview) {
  const server = http.createServer(async (req, res) => {
    if ((await review.handle(req, res, new URL(req.url!, "http://localhost"))) === false) res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const call = async (route: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${port}/api/${route}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })).json();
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

test("closing a review answers the `mex wait` that waits on it", async () => {
  const review = new OpenReview({ reviewDir: await reviewDir("a") });
  const { call, stop } = await serve(review);
  const waiting = call("wait?timeout=60000");
  while (!(await call("threads")).agentConnected) await new Promise((r) => setTimeout(r, 10));
  review.close();
  assert.deepEqual(await waiting, { type: "timeout" });
  stop();
});

test("a closed review leaves no watch and no timer behind", async () => {
  const dir = await reviewDir("a");
  // Unref'd timers are not in this list; a watch is, and it is what would keep reading the disk.
  const running = () => process.getActiveResourcesInfo().filter((r) => /FSEvent|Timeout/.test(r)).length;
  const before = running();
  const review = new OpenReview({ reviewDir: dir });
  assert.ok(running() > before);
  review.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(running(), before);
});
