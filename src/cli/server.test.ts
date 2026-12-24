import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import type { ServerInfo, ServerStatus } from "../server/serverInfo.ts";

// The commands as they are run, each a process of its own, on projects made for the test.

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "index.ts");
const PATCH = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n";
const projects: Project[] = [];

class Project {
  dir: string;
  constructor(dir: string) {
    this.dir = dir;
    projects.push(this);
  }

  get reviews() {
    return path.join(this.dir, ".mex", "reviews");
  }

  /** Runs `mex` and resolves with what it printed, whether it failed or not. */
  mex(args: string[], input = "", env: Record<string, string> = {}): Promise<{ code: number; out: string; err: string }> {
    return new Promise((resolve) => {
      const child = execFile(process.execPath, ["--experimental-strip-types", "--no-warnings", CLI, ...args], { cwd: this.dir, env: { ...process.env, MEX_PORT: "", MEX_HOST: "", ...env } }, (err, out, stderr) =>
        resolve({ code: err ? Number(err.code) || 1 : 0, out, err: stderr }),
      );
      child.stdin!.end(input);
    });
  }

  async start(name: string, ...args: string[]) {
    const done = await this.mex(["start", name, "--serve", "--no-open", ...args], PATCH);
    assert.equal(done.code, 0, done.err);
    return done;
  }

  async wait(review: string, seconds = "0.05") {
    const { out, err } = await this.mex(["wait", "--review", review, "--timeout", seconds]);
    return out ? JSON.parse(out) : { failed: err.trim() };
  }

  /** The server of a review. */
  info(review = "one"): ServerInfo {
    return JSON.parse(readFileSync(path.join(this.reviews, review, "server.json"), "utf8"));
  }

  /** Asks the server of the review that the route names. */
  async post(route: string, body: unknown = {}, headers: Record<string, string> = {}) {
    return fetch(new URL(`/api/reviews/${route}`, this.info(route.split("/")[0]).url), { method: "POST", headers, body: JSON.stringify(body) });
  }

  async get(route: string) {
    return (await fetch(new URL(`/api/reviews/${route}`, this.info(route.split("/")[0]).url))).json();
  }

  async status(review = "one"): Promise<ServerStatus> {
    return (await fetch(new URL("/api/server", this.info(review).url))).json();
  }

  comment(review: string, text: string) {
    return this.post(`${review}/threads`, { anchor: { kind: "file", file: "a.txt" }, text });
  }

  async kill(review = "one") {
    process.kill(this.info(review).pid, "SIGKILL");
    await gone(this.info(review).pid);
  }
}

const project = async () => new Project(await mkdtemp(path.join(tmpdir(), "mex-cli-")));
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** Looks until it is so; says what was waited for when it does not come. */
async function until(what: string, so: () => unknown) {
  for (const end = Date.now() + 10_000; !(await so()); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) throw new Error(`waited in vain: ${what}`);
}
const gone = (pid: number) => until(`the end of ${pid}`, () => !alive(pid));

after(async () => {
  await Promise.all(
    projects.map(async (p) => {
      const names = existsSync(p.reviews) ? readdirSync(p.reviews) : [];
      for (const name of names) if (existsSync(path.join(p.reviews, name, "server.json"))) await p.mex(["stop", "--review", name]);
    }),
  );
});

describe("a server for each review", { concurrency: 4, timeout: 60_000 }, () => {
  test("two reviews and a grill each have their own, and what happens to one leaves the others", async () => {
    const p = await project();
    assert.match((await p.start("one")).out, /^Review: one$/m);
    assert.match((await p.start("two")).out, new RegExp(`Review UI: http://localhost:${p.info("two").port}/reviews/two/`));
    const grill = await p.mex(["grill", "An idea", "--name", "g", "--serve", "--no-open"], "The idea.");
    assert.match(grill.out, new RegExp(`Grill UI: http://localhost:${p.info("grill-g").port}/reviews/grill-g/`));
    const others = () => ["two", "grill-g"].map((name) => p.info(name));
    const before = others();
    assert.equal(new Set([p.info(), ...before].flatMap(({ pid, port }) => [pid, port])).size, 6);

    await p.comment("one", "to one");
    await p.comment("two", "to two");
    assert.equal((await p.wait("one")).text, "to one");
    await p.post("one/finish", { note: "Done." });
    assert.deepEqual(await p.wait("one"), { type: "finished", note: "Done." });
    // Killed, brought back and stopped: each time it is this one alone.
    await p.kill();
    assert.deepEqual(await p.wait("one"), { type: "finished", note: "Done." });
    assert.match((await p.mex(["stop", "--review", "one"])).out, /stopped the server of one/);
    assert.deepEqual(others(), before);
    assert.ok(before.every(({ pid }) => alive(pid)));

    assert.equal((await p.wait("two")).text, "to two");
    // The one started last is the default. A review is found by its directory too.
    assert.equal((await p.mex(["answer", "1", "Yes."])).code, 0);
    assert.equal((await p.get("two/threads")).threads[0].messages[1].text, "Yes.");
    assert.equal((await p.wait(path.join(p.reviews, "grill-g"))).type, "timeout");
    // The bare address leads to the review, and no other one is found there.
    assert.equal((await fetch(p.info("two").url, { redirect: "manual" })).headers.get("location"), "/reviews/two/");
    assert.equal((await fetch(new URL("/api/reviews/grill-g/threads", p.info("two").url))).status, 404);
    assert.match((await p.wait("three")).failed, /no review three/);
  });

  test("starts at the same moment make one server for a review, and one for each of several", async () => {
    const p = await project();
    const ports = (await Promise.all(["a", "a", "a", "b", "c"].map((name) => p.start(name)))).map(({ out }) => out.match(/http:\/\/localhost:(\d+)/)![1]);
    assert.equal(new Set(ports.slice(0, 3)).size, 1);
    assert.equal(new Set(ports).size, 3);
    for (const name of ["a", "b", "c"]) assert.deepEqual(readdirSync(path.join(p.reviews, name)).sort(), ["01", "server.json", "server.log"]);
  });

  test("a review that could not be started leaves nothing behind, and one that was open goes on", async () => {
    const p = await project();
    await p.start("one");
    const { pid } = p.info();
    for (const args of [["start", "none", "--base", "nothing", "--head", "nowhere"], ["start", "--reuse", "--target", "none"]]) {
      const { code, err } = await p.mex(args);
      assert.equal(code, 1, err);
      await until("the end of its server", () => !existsSync(path.join(p.reviews, "none")));
    }
    assert.equal((await p.mex(["start", "one", "--base", "nothing", "--head", "nowhere"])).code, 1);
    assert.deepEqual([p.info().pid, (await p.wait("one")).type], [pid, "timeout"]);
  });

  test("with a fixed port the reviews take turns: a new one waits for the end of the one before", async () => {
    const p = await project();
    const free = http.createServer();
    await new Promise<void>((resolve) => free.listen(0, "127.0.0.1", resolve));
    const { port } = free.address() as AddressInfo;
    await new Promise((resolve) => free.close(resolve));
    const start = (name: string) => p.mex(["start", name, "--serve", "--no-open"], PATCH, { MEX_PORT: String(port) });
    assert.equal((await start("one")).code, 0);
    const refused = await start("two");
    assert.deepEqual([refused.code, /port \d+ is taken by the review one: finish it/.test(refused.err)], [1, true], refused.err);
    assert.equal(existsSync(path.join(p.reviews, "two")), false);
    // Finished is not enough: the note may still be waiting for the agent.
    await p.post("one/finish", { note: "Go." });
    assert.equal((await start("two")).code, 1);
    await p.wait("one");
    const second = await start("two");
    assert.equal(second.code, 0, second.err);
    assert.deepEqual([p.info("two").port, p.info().stopped], [port, true]);
  });

  test("a killed server is brought back by the next command, at the same address and with everything", async () => {
    const p = await project();
    await p.start("one");
    const { port } = p.info();
    await p.comment("one", "why?");
    await p.kill();
    assert.equal((await p.wait("one")).text, "why?");
    assert.equal(p.info().port, port);
    assert.equal((await p.mex(["answer", "1", "--review", "one", "Because."])).code, 0);
    await p.post("one/finish", { note: "Rename it." });
    await p.kill();
    assert.deepEqual(await p.wait("one"), { type: "finished", note: "Rename it." });
    // It dies under a `mex wait`: the same command goes on with the next server.
    await p.start("one");
    const waiting = p.wait("one", "20");
    await until("the agent", async () => (await p.get("one/threads")).agentConnected);
    await p.kill();
    await until("the next server", () => p.get("one/threads").catch(() => null));
    await p.comment("one", "still there?");
    assert.equal((await waiting).text, "still there?");
  });

  test("mex wait lasts until there is something to do, for the review it began with, and ends when the server is stopped", async () => {
    const p = await project();
    await p.start("one");
    let ended = false;
    const waiting = p.mex(["wait"]).finally(() => (ended = true));
    await until("the agent", async () => (await p.get("one/threads")).agentConnected);
    await p.start("two");
    await p.post("two/finish", {});
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(ended, false);
    await p.post("one/finish", { note: "Go." });
    assert.deepEqual(JSON.parse((await waiting).out), { type: "finished", note: "Go." });
    // It ends when somebody stops the server, instead of bringing it back.
    await p.start("three");
    const stopped = p.mex(["wait", "--review", "three"]);
    await until("the agent", async () => (await p.get("three/threads")).agentConnected);
    await p.mex(["stop"]);
    const { code, err } = await stopped;
    assert.deepEqual([code, /no server running/.test(err)], [1, true], err);
    assert.equal(p.info("three").stopped, true);
  });

  test("a session of Codex need not stay for mex wait: it gets a message when there is something for it", { skip: process.platform === "win32" }, async () => {
    const p = await project();
    const bin = path.join(p.dir, "bin");
    const [log, broken] = [path.join(p.dir, "queued"), path.join(p.dir, "no-queue")];
    await mkdir(bin);
    // Runs a command as an agent does, and takes messages: `codex queue`.
    const fake = `#!${process.execPath}
      const { existsSync, appendFileSync } = require("node:fs");
      const [command, ...args] = process.argv.slice(2);
      if (command === "queue") {
        if (args[0] === "--help") console.log(existsSync(${JSON.stringify(broken)}) ? "Usage: codex [OPTIONS] [PROMPT]" : "Usage: codex queue --thread <THREAD> --message <TEXT>");
        else appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
      } else {
        require("node:child_process").spawn(process.execPath, args, { stdio: "inherit" }).on("exit", (code) => process.exit(code));
      }`;
    await writeFile(path.join(bin, "codex"), fake, { mode: 0o755 });
    const thread = "01a2a259-a703-7432-96ee-eed8eead8541";
    const env = { ...process.env, MEX_PORT: "", MEX_HOST: "", CODEX_THREAD_ID: thread, PATH: `${bin}:${process.env.PATH}` };
    const inCodex = (how: string, ...args: string[]) =>
      new Promise<string>((resolve) => execFile(path.join(bin, "codex"), [how, "--experimental-strip-types", "--no-warnings", CLI, ...args], { cwd: p.dir, env }, (_err, out) => resolve(out)));
    const queued = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
    const started = await p.mex(["start", "one", "--serve", "--no-open"], PATCH, { PATH: env.PATH, CODEX_HOME: process.env.CODEX_HOME ?? "" });
    assert.equal(started.code, 0, started.err);

    assert.equal(JSON.parse(await inCodex("tui", "wait")).type, "later");
    assert.equal((await p.get("one/threads")).agent, "waiting");
    // A server that is killed meanwhile leaves it to the next one.
    await p.kill();
    await p.mex(["threads"], "", { PATH: env.PATH });
    await p.mex(["wait", "--timeout", "0.01"], "", { PATH: env.PATH });
    await p.post("one/finish", { note: "Go." });
    await until("the message", () => queued().length > 0);
    const [[, id, , message]] = queued();
    assert.equal(id, thread);
    assert.match(message, /^\[mex\] The user finished the review "one"\. Run `mex wait --review one`/);
    assert.equal((await p.get("one/threads")).finishTaken, false);
    assert.deepEqual(JSON.parse(await inCodex("tui", "wait")), { type: "finished", note: "Go." });
    assert.equal((await p.get("one/threads")).finishTaken, true);
    assert.equal(queued().length, 1);

    // It stays with the command where its session ends with the turn, and where Codex takes no messages.
    await p.mex(["serve", "--no-open"], "", { PATH: env.PATH });
    await writeFile(broken, "");
    const waiting = [inCodex("exec", "wait"), inCodex("tui", "wait")];
    await until("the agent", async () => (await p.get("one/threads")).agentConnected);
    await new Promise((r) => setTimeout(r, 1_000));
    await p.post("one/finish", { note: "Again." });
    for (const out of await Promise.all(waiting)) assert.deepEqual(JSON.parse(out), { type: "finished", note: "Again." });
    assert.equal(queued().length, 1);
  });

  test("a review finished with no agent there keeps its note for the next one, however long that takes", async () => {
    const p = await project();
    const finish = async (note: string) => {
      await p.post("one/finish", { note });
      await p.mex(["stop"]);
    };
    await p.start("one");
    await finish("Go.");
    assert.deepEqual(await p.wait("one"), { type: "finished", note: "Go." });
    // The agent has it: started again, the review goes on.
    await p.start("one");
    assert.equal((await p.get("one/threads")).finished, false);
    // `/mex` in a new session, with nothing changed: what the user asked for is still to be done.
    await finish("Rename it.");
    await p.start("one", "--agent", "claude");
    assert.deepEqual(await p.wait("one"), { type: "finished", note: "Rename it." });
    // With changes it is a new round, which has the note of the one before in its prompt.
    await finish("Again.");
    const { code, err } = await p.mex(["start", "one", "--serve", "--no-open"], PATCH.replace("two", "three"));
    assert.equal(code, 0, err);
    assert.equal((await p.get("one/threads")).finished, false);
  });

  test("an address given with --host is for that server, and the one that takes its place", async () => {
    const p = await project();
    await p.start("one");
    await p.mex(["stop"]);
    await p.mex(["serve", "--review", "one", "--no-open", "--host", "localhost"]);
    assert.equal(p.info().host, "localhost");
    await p.kill();
    await p.wait("one");
    assert.equal(p.info().host, "localhost");
    await p.mex(["stop"]);
    await p.start("one");
    assert.equal(p.info().host, "127.0.0.1");
  });

  test("a stopped server stays stopped until its review is opened", async () => {
    const p = await project();
    await p.start("one");
    const { pid, port } = p.info();
    await p.wait("one");
    assert.match((await p.mex(["stop"])).out, /stopped the server of one\. It is saved/);
    assert.equal(alive(pid), false);
    assert.match((await p.wait("one")).failed, /no server running/);
    assert.match((await p.mex(["serve", "--review", "one", "--no-open"])).out, new RegExp(`:${port}/reviews/one/`));
  });

  test("what an earlier server left does not lead astray: its port taken, its process id another's, a lock nobody holds", async (t) => {
    const p = await project();
    // Another program answers on the port, with the process id of this one.
    const other = http.createServer((_req, res) => res.end("{}"));
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    t.after(() => (other.closeAllConnections(), other.close()));
    const { port } = other.address() as AddressInfo;
    await mkdir(path.join(p.reviews, "one"), { recursive: true });
    writeFileSync(path.join(p.reviews, "one", "server.json"), JSON.stringify({ port, host: "127.0.0.1", pid: process.pid, url: `http://localhost:${port}/` }));
    const dead = spawn(process.execPath, ["-e", ""]);
    await new Promise((resolve) => dead.on("exit", resolve));
    writeFileSync(path.join(p.reviews, "one", "server.lock"), String(dead.pid));
    await p.start("one");
    assert.notEqual(p.info().port, port);
    // A port that is asked for is not replaced by another.
    await p.mex(["stop"]);
    const refused = await p.mex(["serve", "--review", "one", "--no-open", "--port", String(port)]);
    assert.deepEqual([refused.code, /port \d+ is taken/.test(refused.err)], [1, true], refused.err);
  });

  test("--fresh starts over under an open page, and a new round leaves the finished one behind", async () => {
    const p = await project();
    await p.start("one");
    await p.comment("one", "old");
    await p.post("one/finish", {});
    const { pid } = p.info();
    await p.start("one", "--fresh");
    assert.equal(p.info().pid, pid);
    const state = await p.get("one/threads");
    assert.deepEqual([state.threads, state.finished], [[], false]);
    await p.comment("one", "new");
    await p.post("one/finish", {});
    const { out } = await p.mex(["start", "one", "--serve", "--no-open"], PATCH.replace("two", "three"));
    assert.match(out, /Round 02/);
    assert.equal((await p.get("one/threads")).finished, false);
    assert.deepEqual(await p.wait("one"), { type: "timeout" });
    const nothing = await p.mex(["start", "none"], "");
    assert.deepEqual([nothing.code, /empty diff/.test(nothing.err)], [1, true]);
  });

  test("aspects and slices are saved by the server, which says what is wrong with them and tells the page", async (t) => {
    const p = await project();
    await p.start("one");
    const { token } = await p.status();
    const page = new WebSocket(`${p.info().url.replace("http", "ws")}api/reviews/one/updates?token=${token}`);
    t.after(() => page.terminate());
    const told: string[] = [];
    page.on("message", (m) => told.push(JSON.parse(String(m)).event));
    await new Promise((resolve) => page.on("open", resolve));

    const saved = await p.mex(["aspect", "1", "--review", "one"], "# The gist\n\n> It says two.\n\n---\n\nIt said one before.\n");
    assert.equal(saved.code, 0, saved.err);
    const file = saved.out.match(/saved (.*\.md)/)![1];
    assert.match(readFileSync(file, "utf8"), /It said one before/);
    await until("the news of the aspect", () => told.includes("reload"));
    const { aspects } = await p.get("one/review");
    assert.match(JSON.stringify(aspects), /It said one before/);

    const refused = await p.mex(["aspect", "1", "--review", "one"], "no title\n");
    assert.equal(refused.code, 1);
    assert.match(refused.err, /was not saved\. Fix this/);
    assert.match(readFileSync(file, "utf8"), /It said one before/);
    assert.match((await p.mex(["aspect", "99", "--review", "one"], "# A\n")).err, /has no aspect 99; its aspects are/);
    // Several at once, as an agent sends them.
    const all = await Promise.all(["2", "3", "4"].map((n) => p.mex(["aspect", n, "--review", "one"], `# Title ${n}\n\n> A summary.\n\n---\n\nText ${n}.\n`)));
    assert.deepEqual(all.map((a) => a.err), ["", "", ""]);
    assert.deepEqual(readdirSync(path.dirname(file)).filter((f) => f.startsWith(".")), []);

    const named = await p.mex(["slices", "--review", "one"], "# The text\nWhat it says.\n@slice a.txt\n\n# The rest\nWhat else.\n@slice a.txt\n");
    assert.equal(named.code, 0, named.err);
    assert.match(named.out, /named 2 slices of round 01/);
    await until("the news of the slices", () => told.includes("slices"));
  });

  test("it stops when the review is not used: not while a page is open, and a finished one does not count", async (t) => {
    const p = await project();
    await p.start("one");
    await p.mex(["stop"]);
    await p.mex(["serve", "--review", "one", "--no-open", "--idle-timeout", "0.02"]);
    const { pid, url } = p.info();
    const { token } = await p.status();
    const page = new WebSocket(`${url.replace("http", "ws")}api/reviews/one/updates?token=${token}`);
    t.after(() => page.terminate());
    const told: string[] = [];
    page.on("message", (m) => told.push(JSON.parse(String(m)).event));
    await new Promise((resolve) => page.on("open", resolve));
    await new Promise((r) => setTimeout(r, 2_500));
    assert.equal(alive(pid), true, "a page is open");
    await p.post("one/finish", {});
    await gone(pid);
    assert.ok(told.includes("threads"));
    assert.equal(p.info().stopped, true);
  });

  test("the commands of an agent that works keep it running with no page open", async () => {
    const p = await project();
    await p.start("one");
    await p.mex(["stop"]);
    await p.mex(["serve", "--review", "one", "--no-open", "--idle-timeout", "0.04"]); // 2.4 s
    const { pid } = p.info();
    for (const end = Date.now() + 5_000; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
      const saved = await p.mex(["aspect", "1", "--review", "one"], "# The gist\n\n> It says two.\n\n---\n\nText.\n");
      assert.equal(saved.code, 0, saved.err);
    }
    assert.equal(p.info().pid, pid);
    await gone(pid);
  });

  test("a finished review is started again without --serve too, and takes comments", async () => {
    const p = await project();
    await p.start("one");
    await p.post("one/finish", { note: "Done." });
    const { code, err } = await p.mex(["start", "one"], PATCH.replace("two", "three"));
    assert.equal(code, 0, err);
    assert.equal((await p.get("one/threads")).finished, false);
    await p.comment("one", "and this?");
    assert.equal((await p.wait("one")).text, "and this?");
  });

  test("a .mex kept elsewhere belongs to the project that links to it, and a review in it to one at a time", { skip: process.platform === "win32" }, async () => {
    const [p, other, checkout, linked] = [await project(), await project(), await project(), await project()];
    const kept = await mkdtemp(path.join(tmpdir(), "mex-cli-kept-"));
    symlinkSync(kept, path.join(p.dir, ".mex"));
    const { out } = await p.start("one");
    assert.ok(out.includes(path.join(realpathSync(p.dir), ".mex", "reviews", "one")), out);
    assert.equal((await p.wait("one")).type, "timeout");
    symlinkSync(kept, path.join(other.dir, ".mex"));
    const shared = await other.mex(["start", "one", "--serve", "--no-open"], PATCH);
    assert.deepEqual([shared.code, /is also one of .*whose server is running/.test(shared.err)], [1, true], shared.err);
    // The .mex of another checkout, whose code would be reviewed instead.
    await mkdir(path.join(checkout.dir, ".git"));
    await mkdir(checkout.reviews, { recursive: true });
    symlinkSync(path.join(checkout.dir, ".mex"), path.join(linked.dir, ".mex"));
    const refused = await linked.mex(["start", "one", "--serve", "--no-open"], PATCH);
    assert.deepEqual([refused.code, /are a link to those of/.test(refused.err)], [1, true], refused.err);
    assert.deepEqual(readdirSync(checkout.reviews), []);
  });

  test("a lock without an owner does not last, and a wait of no number is refused", async () => {
    const p = await project();
    await mkdir(path.join(p.reviews, "one"), { recursive: true });
    const lock = path.join(p.reviews, "one", "server.lock");
    writeFileSync(lock, "");
    utimesSync(lock, new Date(), new Date(Date.now() - 60_000));
    const began = Date.now();
    await p.start("one");
    assert.ok(Date.now() - began < 10_000);
    for (const wrong of ["abc", "540s", "", "-1"]) assert.match((await p.mex(["wait", `--timeout=${wrong}`])).err, /--timeout is a number of seconds/);
  });

  test("another site can neither send anything nor listen", async (t) => {
    const p = await project();
    await p.start("one");
    assert.equal((await p.post("one/finish", {}, { "Sec-Fetch-Site": "cross-site" })).status, 403);
    const refused = async (query: string, headers = {}) => {
      const page = new WebSocket(`${p.info().url.replace("http", "ws")}api/reviews/one/updates${query}`, { headers });
      t.after(() => page.terminate());
      return new Promise((resolve) => (page.on("open", () => resolve("open")), page.on("error", (err) => resolve(err.message))));
    };
    const { token } = await p.status();
    assert.match(String(await refused("")), /403/);
    assert.match(String(await refused(`?token=${token}`, { "Sec-Fetch-Site": "same-site" })), /403/);
    assert.equal(await refused(`?token=${token}`, { "Sec-Fetch-Site": "same-origin" }), "open");
    assert.match(String(await refused(`?token=${token}`, { "Sec-Fetch-Site": "same-origin", Host: "evil.example" })), /403/);
  });

  test("a site that points its own name at this machine gets nothing, and a name that is allowed does", async () => {
    const p = await project();
    await p.start("one");
    const asked = (host: string, path = "/api/server", method = "GET") =>
      new Promise<number>((resolve, reject) => {
        const headers = { Host: host, "Sec-Fetch-Site": "same-origin" };
        // `agent: false`: a kept connection would be to the server stopped below.
        http.request({ host: "127.0.0.1", port: p.info().port, path, method, headers, agent: false }, (res) => (res.resume(), resolve(res.statusCode!))).on("error", reject).end("{}");
      });
    const port = p.info().port;
    for (const [path, method] of [["/api/server"], ["/"], ["/reviews/one/"], ["/api/reviews/one/review"], ["/api/reviews/one/finish", "POST"]]) assert.equal(await asked(`evil.example:${port}`, path, method), 403);
    assert.equal((await p.get("one/threads")).finished, false);
    for (const own of [`localhost:${port}`, "127.0.0.1", `192.168.1.5:${port}`, `[::1]:${port}`]) assert.equal(await asked(own), 200, own);
    await p.mex(["stop"]);
    await p.mex(["serve", "--review", "one", "--no-open"], "", { MEX_ALLOWED_HOSTS: "other.test, Mex.example" });
    assert.deepEqual([await asked(`mex.example:${p.info().port}`), await asked("evil.example")], [200, 403]);
  });

  test("a grill finished with no agent there and run again still has its finish for the agent", async () => {
    const p = await project();
    const run = async () => {
      const { code, out, err } = await p.mex(["grill", "An idea", "--name", "g", "--serve", "--no-open", "--agent", "claude"], "The idea.");
      assert.equal(code, 0, err);
      return out;
    };
    await run();
    await p.post("grill-g/finish", { note: "Build it." });
    assert.match(await run(), /Reopened/);
    const event = await p.wait("grill-g");
    assert.deepEqual([event.type, event.note], ["finished", "Build it."]);
    // The agent has it: run again, the grill goes on.
    await run();
    assert.equal((await p.get("grill-g/threads")).finished, false);
  });
});
