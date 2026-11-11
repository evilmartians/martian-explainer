import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.ts";
import { startReview } from "./review.ts";
import { appendBreadcrumbs, breadcrumbsLocation, breadcrumbsName, enableBreadcrumbs, loadDecisions, readBreadcrumbs, validateBreadcrumb } from "./breadcrumbs.ts";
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


test("a round shows the log of the branch it was started on, wherever HEAD is now", async () => {
  const dir = await project();
  await enableBreadcrumbs(dir);
  await appendBreadcrumbs(dir, [{ source: "default", question: "Retry?", answer: "No", reason: "*idempotent*" }]);
  await writeFile(path.join(dir, "a.txt"), "two\n");
  await writeFile(path.join(dir, "prompt.md"), "## One\n");
  const opts = { projectDir: dir, subject: "s", target: "uncommitted", base: "HEAD", head: "WORKTREE", aspectsFile: path.join(dir, "prompt.md"), followupFile: path.join(dir, "prompt.md") };
  const { dir: roundDir } = await startReview(opts);
  const targetDir = path.dirname(roundDir);

  await git(dir, ["checkout", "-q", "-b", "other"]);
  const decisions = await loadDecisions(targetDir, "01");
  assert.equal(decisions.branch, "feat/decisions");
  assert.equal(decisions.logging, true);
  assert.deepEqual(decisions.entries.map((e) => e.question), ["Retry?"]);
  assert.match(decisions.entries[0].reasonHtml!, /<em>idempotent<\/em>/);
  assert.equal(decisions.entries[0].answerHtml, "No");

  // A round from before breadcrumbs has no branch: the project's current one is used.
  const meta = path.join(roundDir, "review.json");
  const { branch, ...old } = JSON.parse(await readFile(meta, "utf8"));
  await writeFile(meta, JSON.stringify(old));
  assert.deepEqual(await loadDecisions(targetDir, "01"), { branch: "other", logging: true, entries: [] });
});

test("a target without a project reads the breadcrumbs.jsonl next to its rounds", async () => {
  const targetDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  await mkdir(path.join(targetDir, "01"));
  assert.deepEqual(await loadDecisions(targetDir, "01"), { branch: null, logging: false, entries: [] });
  await writeFile(path.join(targetDir, "breadcrumbs.jsonl"), JSON.stringify({ id: "1", time: "", source: "plan", question: "Use `x`?", answer: "A", alternatives: [{ option: "*B*" }], details: "# Plan" }) + "\n");
  const decisions = await loadDecisions(targetDir, "01");
  assert.equal(decisions.logging, true);
  assert.equal(decisions.entries[0].detailsHtml, "<h1>Plan</h1>\n");
  assert.equal(decisions.entries[0].questionHtml, "Use <code>x</code>?");
  assert.deepEqual(decisions.entries[0].alternatives, [{ option: "*B*", optionHtml: "<em>B</em>" }]);
});
