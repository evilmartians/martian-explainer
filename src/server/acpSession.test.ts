import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { OMP, openAcp, opencodeEnv } from "./acpSession.ts";

/**
 * An agent of the protocol, as a script for `node -e`. On a prompt it writes
 * a note, asks permission to read a file and to edit one, then answers with
 * the prompt it got. Every message it receives goes to stderr: the log.
 */
const AGENT = `
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const update = (u) => out({ method: "session/update", params: { sessionId: "s1", update: u } });
const waiting = new Map();
const ask = (id, toolCall) => new Promise((resolve) => {
  waiting.set(id, resolve);
  out({ id, method: "session/request_permission", params: { sessionId: "s1", toolCall, options: [
    { optionId: "once", kind: "allow_once", name: "Allow once" },
    { optionId: "no", kind: "reject_once", name: "Reject" },
  ] } });
});
let buffer = "";
process.stdin.on("data", async (chunk) => {
  buffer += chunk;
  for (let i = buffer.indexOf("\\n"); i >= 0; i = buffer.indexOf("\\n")) {
    const m = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    console.error(JSON.stringify(m));
    if (m.method === "initialize") out({ id: m.id, result: { protocolVersion: Number(process.env.FAKE_VERSION ?? 1), agentCapabilities: {} } });
    else if (m.method === "session/new" && process.env.FAKE_OPTIONS) out({ id: m.id, result: { sessionId: "s1", configOptions: [
      { id: "model", category: "model", currentValue: "m1", options: [{ value: "m1" }] },
      { id: "agent", category: "mode", currentValue: "build", options: [{ value: "build" }, { options: [{ value: "plan" }] }] },
    ] } });
    else if (m.method === "session/new") out({ id: m.id, result: { sessionId: "s1", modes: { currentModeId: "build", availableModes: [{ id: "build" }, { id: "plan" }] } } });
    else if (m.method === "session/set_mode" || m.method === "session/set_config_option") out({ id: m.id, result: {} });
    else if (m.method === "session/prompt") {
      const text = m.params.prompt[0].text;
      if (text.endsWith("refuse")) { out({ id: m.id, result: { stopReason: "refusal" } }); continue; }
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Let me look." } });
      update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "read", kind: "read", status: "pending" });
      update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress", locations: [{ path: process.cwd() + "/src/a.ts" }] });
      const read = await ask(100, { toolCallId: "t1" });
      update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", title: "a.ts" });
      update({ sessionUpdate: "tool_call", toolCallId: "t3", title: "grep", kind: "search", status: "pending", rawInput: {} });
      update({ sessionUpdate: "tool_call_update", toolCallId: "t3", status: "in_progress", rawInput: { pattern: "answer" } });
      update({ sessionUpdate: "tool_call", toolCallId: "t2", title: "Edit src/a.ts", kind: "edit", status: "pending" });
      const edit = await ask(101, { toolCallId: "t2", kind: "edit" });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "read:" + read + " " } });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "edit:" + edit + " asked:" + text } });
      out({ id: m.id, result: { stopReason: "end_turn" } });
    } else if (m.id !== undefined && waiting.has(m.id)) {
      waiting.get(m.id)(m.result.outcome.optionId ?? m.result.outcome.outcome);
    }
  }
});
`;

async function open(t: TestContext, mode?: string, env?: Record<string, string>) {
  // The agent reports paths under its real working directory.
  const cwd = await realpath(await mkdtemp(path.join(tmpdir(), "mex-acp-")));
  const log = path.join(cwd, "log");
  const session = openAcp({ command: process.execPath, args: ["-e", AGENT], mode, env: env && (() => env) })({ cwd, instructions: "INSTRUCTIONS", log });
  // Left running, the agent would keep the test process alive.
  t.after(() => session.stop());
  const received = async () => (await readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  return { session, received };
}

test("the reply is streamed, reading is allowed and writing is refused", async (t) => {
  const { session, received } = await open(t, "plan");
  const drafts: string[] = [];
  const activities: string[] = [];
  const reply = await session.ask("first", (soFar) => drafts.push(soFar), (activity) => activities.push(activity));
  assert.equal(reply, "read:once edit:no asked:INSTRUCTIONS\n\nfirst");
  // What was written before the tool call is taken back; the answer then grows.
  assert.deepEqual(drafts.slice(0, 3), ["Let me look.", "", "read:once "]);
  assert.equal(drafts.at(-1), reply);
  assert.deepEqual(activities, ["Reading src/a.ts", "Searching for answer", "Edit src/a.ts"]);
  // The instructions go in once.
  assert.match(await session.ask("second"), /asked:second$/);
  const messages = await received();
  assert.deepEqual(messages[0].params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.deepEqual(messages.find((m) => m.method === "session/set_mode")?.params, { sessionId: "s1", modeId: "plan" });
});

test("a mode the agent offers as a configuration option is set as one, also from a group", async (t) => {
  const { session, received } = await open(t, "plan", { FAKE_OPTIONS: "1" });
  await session.ask("first");
  const messages = await received();
  assert.deepEqual(messages.find((m) => m.method === "session/set_config_option")?.params, { sessionId: "s1", configId: "agent", value: "plan" });
  assert.equal(messages.some((m) => m.method === "session/set_mode"), false);
});

test("without its mode the session fails: nothing else keeps the agent from writing", async (t) => {
  const { session, received } = await open(t, "readonly");
  await assert.rejects(session.ask("first"), /it has no mode "readonly"/);
  assert.equal((await received()).some((m) => m.method === "session/prompt"), false);
});

test("OpenCode keeps the user's inline JSONC configuration next to an agent that only reads", () => {
  const config = JSON.parse(opencodeEnv(`{
    // Keep the user's model and agent.
    "model": "a/b",
    "agent": { "mine": { "mode": "primary" } },
  }`).OPENCODE_CONFIG_CONTENT);
  assert.equal(config.model, "a/b");
  assert.deepEqual(config.agent.mine, { mode: "primary" });
  assert.deepEqual(config.agent["mex-answer"].permission, { "*": "deny", read: "allow", grep: "allow", glob: "allow", list: "allow" });
});

test("OpenCode reports invalid inline settings instead of dropping them", () => {
  for (const invalid of ["not json", "null", "[]"]) assert.throws(() => opencodeEnv(invalid), /OPENCODE_CONFIG_CONTENT/);
});

test("a turn that does not end with an answer fails", async (t) => {
  const { session } = await open(t);
  await assert.rejects(session.ask("refuse"), /the turn ended with refusal/);
});

test("a command that is not there fails the first ask", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "mex-acp-"));
  const session = openAcp({ command: "mex-no-such-agent", args: [] })({ cwd, instructions: "", log: path.join(cwd, "log") });
  await assert.rejects(session.ask("first"), /could not start mex-no-such-agent/);
});

test("Oh My Pi, which has no read-only mode, is started with the reading tools alone", () => {
  assert.equal(OMP.mode, undefined);
  // Without `--no-tools` the list in `--tools` is not the whole of it: MCP and extension tools are added.
  assert.ok(OMP.args.includes("--no-tools"));
  assert.deepEqual(OMP.args.filter((arg) => arg.startsWith("--tools")), ["--tools=read,grep,glob"]);
});
