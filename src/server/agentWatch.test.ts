import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentWatch, findAgentPid } from "./agentWatch.ts";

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
