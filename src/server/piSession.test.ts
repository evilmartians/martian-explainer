import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openPi } from "./piSession.ts";

const AGENT = `#!/usr/bin/env node
const assert = require("node:assert/strict");
const out = (record) => console.log(JSON.stringify(record));
const chunk = (delta) => out({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta } });
const end = (content, stopReason = "stop", errorMessage) => out({ type: "message_end", message: {
  role: "assistant", content: [{ type: "text", text: content }], stopReason, errorMessage,
} });
assert.deepEqual(process.argv.slice(2), [
  "--mode", "rpc", "--no-session", "--tools", "read,grep,find,ls", "--no-extensions", "--no-mcp",
  "--no-skills", "--no-prompt-templates", "--append-system-prompt", "INSTRUCTIONS", "--model", "provider/model",
]);
let count = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, type, message } = JSON.parse(line);
  assert.equal(type, "prompt");
  if (message === "exit") process.exit(1);
  const success = message !== "reject";
  out({ type: "response", id, command: "prompt", success, error: success ? undefined : "prompt refused" });
  if (!success) return;
  if (message === "fail") {
    end("", "error", "provider failed");
  } else if (message === "fail silently") {
    end("Half an ans", "error", "");
  } else {
    chunk("Let me look.");
    end("Let me look.", "toolUse");
    out({ type: "tool_execution_start", toolName: "read", args: { path: 123 } });
    out({ type: "tool_execution_start", toolName: "ls", args: { path: [] } });
    out({ type: "tool_execution_start", toolName: "grep", args: { pattern: { toString: 1 } } });
    out({ type: "tool_execution_start", toolName: "read", args: { path: process.cwd() + "/src/a.ts" } });
    out({ type: "tool_execution_start", toolName: "grep", args: { pattern: "answer" } });
    end("", "error", "retrying");
    out({ type: "agent_end", willRetry: true });
    out({ type: "message_start", message: { role: "assistant" } });
    chunk("Answer ");
    chunk(message);
    end("Answer " + message + " (#" + ++count + ")");
  }
  out({ type: "agent_settled", aborted: false });
});
`;

async function open(t: TestContext) {
  const cwd = await realpath(await mkdtemp(path.join(tmpdir(), "mex-pi-")));
  await writeFile(path.join(cwd, "pi"), AGENT, { mode: 0o755 });
  const previous = process.env.PATH;
  process.env.PATH = `${cwd}${path.delimiter}${previous ?? ""}`;
  try {
    const session = openPi({ cwd, instructions: "INSTRUCTIONS", model: "provider/model", log: path.join(cwd, "log") });
    t.after(async () => {
      session.stop();
      await rm(cwd, { recursive: true, force: true });
    });
    return session;
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
}

const options = { skip: process.platform === "win32", timeout: 5000 };

test("Pi streams successive replies despite invalid tool arguments and retries", options, async (t) => {
  const session = await open(t);
  const drafts: string[] = [];
  const activities: string[] = [];
  assert.equal(await session.ask("first", (text) => drafts.push(text), (activity) => activities.push(activity)), "Answer first (#1)");
  assert.deepEqual(drafts, ["Let me look.", "", "Answer ", "Answer first", "Answer first (#1)"]);
  assert.deepEqual(activities, ["Reading src/a.ts", "Searching for answer"]);
  assert.equal(await session.ask("second"), "Answer second (#2)");
});

test("Pi reports command errors, provider errors, and subprocess exits", options, async (t) => {
  const session = await open(t);
  await assert.rejects(session.ask("reject"), /pi failed: prompt refused/);
  await assert.rejects(session.ask("fail"), /pi failed: provider failed/);
  await assert.rejects(session.ask("fail silently"), /pi failed: error/);
  await assert.rejects(session.ask("exit"), /pi exited/);
});
