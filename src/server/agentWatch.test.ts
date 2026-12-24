import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AgentWatch, codexSession, detectAgent, findAgentPid } from "./agentWatch.ts";

const never = { waiting: false, lastWait: 0 };

test("an agent that writes is working, and silent once nothing has happened for too long", () => {
  let now = 1_000;
  const watch = new AgentWatch({ now: () => now, silentMs: 100 });
  assert.equal(watch.state(never), "working");
  now += 101;
  assert.equal(watch.state(never), "silent");
  watch.work();
  assert.equal(watch.state(never), "working", "a written aspect is a sign of life");
});

test("an agent whose process has exited is gone, until another one opens the review", () => {
  const dead = new Set([7]);
  const watch = new AgentWatch({ pid: 7, alive: (pid) => !dead.has(pid) });
  assert.equal(watch.state(never), "gone");
  assert.equal(watch.state({ waiting: true, lastWait: Date.now() }), "waiting", "a `mex wait` is somebody listening, whatever the pid");
  assert.equal(watch.exited(), true, "but the process is known to be gone");
  watch.register(8);
  assert.equal(watch.state(never), "working");
});

test("an agent that left its wait loop is silent at once, and working again when it reopens the review", () => {
  let now = 1_000;
  const watch = new AgentWatch({ now: () => now });
  now = 5_000;
  assert.equal(watch.state({ waiting: false, lastWait: 4_000 }), "silent");
  watch.register(undefined); // `/mex rerun` on the running server
  assert.equal(watch.state({ waiting: false, lastWait: 4_000 }), "working");
});

test("the agent's process is found among the ancestors only by its name", () => {
  assert.equal(findAgentPid("no-such-agent-name"), undefined);
});

test("Pi detection matches the Node entry point, not later arguments", { skip: process.platform === "win32" }, async (t) => {
  const cwd = await mkdtemp(path.join(tmpdir(), "mex-agent-watch-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const script = path.join(cwd, "@earendil-works/pi-coding-agent/dist/bundle/cli.js");
  const keepAlive = "setInterval(() => {}, 1000)";
  await mkdir(path.dirname(script), { recursive: true });
  await writeFile(script, keepAlive);

  const matches = async (args: string[]) => {
    const child = spawn(process.execPath, args, { stdio: "ignore" });
    await once(child, "spawn");
    try {
      return findAgentPid("pi", child.pid) === child.pid;
    } finally {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  };

  assert.equal(await matches(["-e", keepAlive, "api", "pi"]), false);
  assert.equal(await matches([script]), true);
});

test("Oh My Pi is found by its entry point, and is not Pi", { skip: process.platform === "win32" }, async (t) => {
  const cwd = await mkdtemp(path.join(tmpdir(), "mex-agent-watch-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const script = path.join(cwd, "@oh-my-pi/pi-coding-agent/dist/cli.js");
  const keepAlive = "setInterval(() => {}, 1000)";
  await mkdir(path.dirname(script), { recursive: true });
  await writeFile(script, keepAlive);

  const matches = async (agent: string, args: string[]) => {
    const child = spawn(process.execPath, args, { stdio: "ignore" });
    await once(child, "spawn");
    try {
      return findAgentPid(agent, child.pid) === child.pid;
    } finally {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  };

  assert.equal(await matches("omp", [script]), true);
  assert.equal(await matches("pi", [script]), false);
  assert.equal(await matches("omp", ["-e", keepAlive, "prompt", "omp"]), false);
});

test("the agent is told by the variables it sets, and by the nearest process when they do not decide", () => {
  const unasked = () => assert.fail("the variables are enough");
  assert.equal(detectAgent({ PI_CODING_AGENT: "true", AI_AGENT: "pi" }, unasked), "pi");
  assert.equal(detectAgent({ AI_AGENT: "pi" }, unasked), "pi");
  assert.equal(detectAgent({ OPENCODE: "1", AGENT: "1" }, unasked), "opencode");
  assert.equal(detectAgent({ OPENCODE_TERMINAL: "1" }, unasked), "opencode");
  assert.equal(detectAgent({ OMPCODE: "1", CLAUDECODE: "1" }, unasked), "omp");
  // One started from the other inherits its variables.
  assert.equal(detectAgent({ PI_CODING_AGENT: "true", OPENCODE: "1" }, () => "opencode"), "opencode");
  assert.equal(detectAgent({ PI_CODING_AGENT: "true", OPENCODE: "1" }, () => undefined), undefined);
  // Another agent's mark is not one of theirs.
  assert.equal(detectAgent({ AI_AGENT: "claude-code" }, () => "pi"), "pi");
  assert.equal(detectAgent({}, () => undefined), undefined);
});

test("a command runs in a session of Codex that can be woken only when Codex is the agent and stays after its turn", () => {
  const session = (agent: string | undefined, command = agent, env: NodeJS.ProcessEnv = { CODEX_THREAD_ID: "t" }) =>
    codexSession(["claude", "codex"], env, () => (agent ? { agent, pid: 1, command: command! } : undefined));
  assert.equal(session("codex"), "t");
  assert.equal(session("codex", "/x/codex app-server --listen unix://"), "t");
  assert.equal(session("codex", "codex", {}), undefined);
  assert.equal(session("codex", "codex exec -s read-only Review it"), undefined);
  assert.equal(session("claude"), undefined, "started from Codex, it has the variable too");
  assert.equal(session(undefined), undefined);
});
