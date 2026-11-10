import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.ts";
import { appendBreadcrumbs, breadcrumbsLocation, breadcrumbsName, enableBreadcrumbs, readBreadcrumbs, validateBreadcrumb } from "./breadcrumbs.ts";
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

test("logging is off until `on`: nothing is written, nothing is excluded", async () => {
  const dir = await project();
  assert.equal((await breadcrumbsLocation(dir))!.enabled, false);
  assert.equal(await appendBreadcrumbs(dir, [{ source: "default", question: "Q", answer: "A" }]), null);
  assert.equal(existsSync(path.join(dir, ".mex")), false);
  assert.doesNotMatch(await readFile(path.join(dir, ".git/info/exclude"), "utf8"), /breadcrumbs/);
  assert.equal(await enableBreadcrumbs(await mkdtemp(path.join(tmpdir(), "mex-"))), null, "outside git");
});

test("appends to the current branch's log from any subdirectory, excluded from git", async () => {
  const dir = await project();
  assert.equal((await enableBreadcrumbs(dir))!.enabled, true);
  await mkdir(path.join(dir, "sub"));
  const file = await appendBreadcrumbs(path.join(dir, "sub"), [{ source: "default", question: "Retry?", answer: "No" }]);
  assert.equal(file, path.join(await realpath(dir), ".mex/breadcrumbs/feat-decisions.jsonl"));
  await appendBreadcrumbs(dir, [{ source: "discussed", question: "Name?", answer: "breadcrumbs", files: ["a.txt"] }]);

  const entries = readBreadcrumbs(file!);
  assert.deepEqual(entries.map((e) => [e.source, e.question, e.answer]), [["default", "Retry?", "No"], ["discussed", "Name?", "breadcrumbs"]]);
  assert.match(entries[0].id, /^[0-9a-f]{8}$/);
  assert.equal(entries[0].head, (await git(dir, ["rev-parse", "HEAD"])).trim());
  assert.equal((await git(dir, ["status", "--porcelain"])).trim(), "", "the log never shows up as a change");
  assert.match(await readFile(path.join(dir, ".git/info/exclude"), "utf8"), /^\.mex\/breadcrumbs\/$/m);
});

test("a detached HEAD logs to detached.jsonl; outside git there is no log", async () => {
  const dir = await project();
  await git(dir, ["checkout", "-q", "--detach"]);
  assert.equal(path.basename((await breadcrumbsLocation(dir))!.file), "detached.jsonl");
  assert.equal(await breadcrumbsLocation(await mkdtemp(path.join(tmpdir(), "mex-"))), null);
  assert.equal(breadcrumbsName("me/feat x"), "me-feat-x");
});

test("unparsable lines are skipped", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const file = path.join(dir, "log.jsonl");
  await writeFile(file, `{"id":"1","question":"Q","answer":"A"}\n{"id":"2","quest\n`);
  assert.deepEqual(readBreadcrumbs(file).map((e) => e.id), ["1"]);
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
});

test("runHook: does nothing while logging is off", async () => {
  const dir = await project();
  const mex = "/p/bin/mex";
  assert.equal(await runHook({ hook_event_name: "SessionStart", cwd: dir }, mex), null);
  assert.equal(await runHook({ ...asked, cwd: dir }, mex), null);
  assert.equal(existsSync(path.join(dir, ".mex")), false);
});

test("runHook: PostToolUse writes to the log of the event's cwd; SessionStart adds context", async () => {
  const dir = await project();
  await enableBreadcrumbs(dir);
  assert.equal(await runHook({ ...asked, cwd: dir }, "/p/bin/mex"), null);
  assert.equal(readBreadcrumbs((await breadcrumbsLocation(dir))!.file).length, 2);

  const start: any = await runHook({ hook_event_name: "SessionStart", cwd: dir }, "/my plugins/bin/mex");
  assert.equal(start.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(start.hookSpecificOutput.additionalContext, /^"\/my plugins\/bin\/mex" breadcrumb <<'EOF'$/m);
  assert.equal(await runHook({ hook_event_name: "SessionStart", cwd: await mkdtemp(path.join(tmpdir(), "mex-")) }, "/p/bin/mex"), null, "nothing outside git");
});

