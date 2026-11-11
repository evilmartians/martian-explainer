import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.ts";
import { appendBreadcrumbs, breadcrumbsLocation, breadcrumbsName, readBreadcrumbs, validateBreadcrumb } from "./breadcrumbs.ts";
import { breadcrumbsFromToolUse, runHook } from "./hooks.ts";

async function project() {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  await git(dir, ["init", "-q", "-b", "feat/decisions"]);
  await git(dir, ["config", "user.email", "t@example.com"]);
  await git(dir, ["config", "user.name", "t"]);
  await writeFile(path.join(dir, "a.txt"), "one\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "init"]);
  return dir;
}

test("appends to the current branch's log from any subdirectory; the first write creates it, excluded from git", async () => {
  const dir = await project();
  assert.equal(await appendBreadcrumbs(dir, []), path.join(await realpath(dir), ".mex/breadcrumbs/feat%2Fdecisions.jsonl"));
  assert.equal(existsSync(path.join(dir, ".mex")), false, "nothing to log, nothing created");
  await mkdir(path.join(dir, "sub"));
  const file = await appendBreadcrumbs(path.join(dir, "sub"), [{ source: "default", question: "Retry?", answer: "No" }]);
  assert.equal(file, path.join(await realpath(dir), ".mex/breadcrumbs/feat%2Fdecisions.jsonl"));
  await appendBreadcrumbs(dir, [{ source: "discussed", question: "Name?", answer: "breadcrumbs", files: ["a.txt"] }]);

  const entries = readBreadcrumbs(file!);
  assert.deepEqual(entries.map((e) => [e.source, e.question, e.answer]), [["default", "Retry?", "No"], ["discussed", "Name?", "breadcrumbs"]]);
  assert.match(entries[0].id, /^[0-9a-f]{8}$/);
  assert.equal(entries[0].head, (await git(dir, ["rev-parse", "HEAD"])).trim());
  assert.equal((await git(dir, ["status", "--porcelain"])).trim(), "", "the log never shows up as a change");
  assert.match(await readFile(path.join(dir, ".git/info/exclude"), "utf8"), /^\.mex\/breadcrumbs\/$/m);
});

test("nothing is logged on a detached HEAD or outside git", async () => {
  const dir = await project();
  await git(dir, ["checkout", "-q", "--detach"]);
  assert.deepEqual(await breadcrumbsLocation(dir), { projectDir: await realpath(dir), branch: null, file: null });
  assert.equal(await appendBreadcrumbs(dir, [{ source: "default", question: "Q", answer: "A" }]), null);
  assert.equal(existsSync(path.join(dir, ".mex")), false);
  assert.equal(await breadcrumbsLocation(await mkdtemp(path.join(tmpdir(), "mex-"))), null);
});

test("branch names map one-to-one to file names", () => {
  assert.equal(breadcrumbsName("feat/api"), "feat%2Fapi");
  assert.equal(breadcrumbsName("feat-api"), "feat-api");
  assert.equal(breadcrumbsName("100%"), "100%25");
  assert.equal(breadcrumbsName("фича"), "%D1%84%D0%B8%D1%87%D0%B0");
  assert.notEqual(breadcrumbsName("фича"), breadcrumbsName("задача"));
});

test("lines that are not valid entries are skipped, the rest of the log is kept", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const file = path.join(dir, "log.jsonl");
  const ok = (id: string) => JSON.stringify({ id, time: "t", source: "default", question: "Q", answer: "A" });
  await writeFile(file, [ok("1"), `{"id":"2","quest`, "null", "{}", `{"id":"3","time":"t","source":"plan","question":"Q"}`, `{"id":"4","time":"t","source":"default","question":"Q","answer":"A","alternatives":"B"}`, ok("5")].join("\n") + "\n");
  assert.deepEqual(readBreadcrumbs(file).map((e) => e.id), ["1", "5"]);
});

test("invalid entries from a writer that skips validation (the hooks) are dropped", async () => {
  const dir = await project();
  const file = await appendBreadcrumbs(dir, [{ source: "plan", question: "Q", answer: "" }, { source: "default", question: "Q", answer: "A" }]);
  assert.deepEqual(readBreadcrumbs(file!).map((e) => e.answer), ["A"]);
});

test("validates what the agent sends", () => {
  assert.deepEqual(validateBreadcrumb({ source: "default", question: "Q", answer: "A", alternatives: [{ option: "B", note: "slower" }], files: ["x"] }), []);
  assert.deepEqual(validateBreadcrumb({ source: "guess", question: "", answer: "A", why: "x", files: "x" }), [
    `"source" must be one of asked, discussed, default, plan`,
    `"question" must be a non-empty string`,
    `"files" must be an array of strings`,
    `unknown field "why"`,
  ]);
  assert.deepEqual(validateBreadcrumb([]), ["expected a JSON object"]);
});

// The shape Claude Code records for an answered AskUserQuestion.
const asked = {
  hook_event_name: "PostToolUse",
  session_id: "s1",
  tool_name: "AskUserQuestion",
  tool_input: {},
  tool_response: {
    questions: [
      { question: "Where should the log live?", header: "Storage", multiSelect: false, options: [
        { label: "Per branch (Recommended)", description: "One JSONL file per branch" },
        { label: "Per session", description: "One file per session" },
      ] },
      { question: "Which events?", header: "Events", multiSelect: true, options: [{ label: "Asked" }, { label: "Plan" }, { label: "Stop" }] },
      { question: "Skipped?", header: "Skip", multiSelect: false, options: [{ label: "A" }, { label: "B" }] },
    ],
    answers: { "Where should the log live?": "Per branch (Recommended)", "Which events?": "Asked, Plan" },
    annotations: { "Where should the log live?": { notes: "branches map to review targets" } },
  },
};

test("AskUserQuestion: one entry per answered question, with the options not taken", () => {
  assert.deepEqual(breadcrumbsFromToolUse(asked), [
    {
      source: "asked",
      question: "Where should the log live?",
      answer: "Per branch (Recommended)",
      reason: "branches map to review targets",
      alternatives: [{ option: "Per session", note: "One file per session" }],
      details: "One JSONL file per branch",
      session: "s1",
    },
    { source: "asked", question: "Which events?", answer: "Asked, Plan", alternatives: [{ option: "Stop" }], session: "s1" },
  ]);
});

test("ExitPlanMode: the approved plan, titled by its first line", () => {
  const plan = "# Breadcrumbs hooks\n\n1. Log answers\n";
  assert.deepEqual(breadcrumbsFromToolUse({ tool_name: "ExitPlanMode", tool_input: { plan } }), [
    { source: "plan", question: "Which implementation plan was approved?", answer: "Breadcrumbs hooks", details: plan.trim() },
  ]);
  assert.deepEqual(breadcrumbsFromToolUse({ tool_name: "ExitPlanMode", tool_input: {} }), []);
  assert.equal(breadcrumbsFromToolUse({ tool_name: "ExitPlanMode", tool_input: { plan: "###\n" } })[0].answer, "An approved plan", "no title in the plan");
});

test("runHook: PostToolUse writes to the log of the event's cwd; SessionStart adds context", async () => {
  const dir = await project();
  assert.equal(await runHook({ ...asked, cwd: dir }, "/p/bin/breadcrumbs"), null);
  assert.equal(readBreadcrumbs((await breadcrumbsLocation(dir))!.file!).length, 2);

  const start: any = await runHook({ hook_event_name: "SessionStart", cwd: dir }, "/my plugins/bin/breadcrumbs");
  assert.equal(start.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(start.hookSpecificOutput.additionalContext, /^"\/my plugins\/bin\/breadcrumbs" log <<'EOF'$/m);
  assert.equal(await runHook({ hook_event_name: "SessionStart", cwd: await mkdtemp(path.join(tmpdir(), "mex-")) }, "/p/bin/breadcrumbs"), null, "nothing outside git");
});
