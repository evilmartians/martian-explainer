import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "../../../engine/git/git.ts";
import { startReview } from "./startReview.ts";
import { appendBreadcrumbs } from "./breadcrumbs.ts";
import { loadDecisions } from "./decisions.ts";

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

test("a round shows the log of the branch it was started on, wherever HEAD is now", async () => {
  const dir = await project();
  await appendBreadcrumbs(dir, [{ source: "default", question: "Retry?", answer: "No", reason: "*idempotent*" }]);
  await writeFile(path.join(dir, "a.txt"), "two\n");
  await writeFile(path.join(dir, "prompt.md"), "## One\n");
  const opts = { projectDir: dir, subject: "s", target: "uncommitted", base: "HEAD", head: "WORKTREE", aspectsFile: path.join(dir, "prompt.md"), followupFile: path.join(dir, "prompt.md") };
  const { dir: roundDir } = await startReview(opts);
  const targetDir = path.dirname(roundDir);

  await git(dir, ["checkout", "-q", "-b", "other"]);
  const decisions = await loadDecisions(targetDir, "01");
  assert.equal(decisions.branch, "feat/decisions");
  assert.deepEqual(decisions.entries.map((e) => e.question), ["Retry?"]);
  assert.match(decisions.entries[0].reasonHtml!, /<em>idempotent<\/em>/);
  assert.equal(decisions.entries[0].answerHtml, "No");

  // A round from before breadcrumbs has no branch: the project's current one is used.
  const meta = path.join(roundDir, "review.json");
  const { branch, ...old } = JSON.parse(await readFile(meta, "utf8"));
  await writeFile(meta, JSON.stringify(old));
  assert.deepEqual(await loadDecisions(targetDir, "01"), { branch: "other", entries: [] });
});

test("a target without a project reads the breadcrumbs.jsonl next to its rounds", async () => {
  const targetDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  await mkdir(path.join(targetDir, "01"));
  assert.deepEqual(await loadDecisions(targetDir, "01"), { branch: null, entries: [] });
  await writeFile(path.join(targetDir, "breadcrumbs.jsonl"), JSON.stringify({ id: "1", time: "", source: "plan", question: "Use `x`?", answer: "A", alternatives: [{ option: "*B*" }], details: "# Plan" }) + "\n");
  const decisions = await loadDecisions(targetDir, "01");
  assert.equal(decisions.entries[0].detailsHtml, "<h1>Plan</h1>\n");
  assert.equal(decisions.entries[0].questionHtml, "Use <code>x</code>?");
  assert.deepEqual(decisions.entries[0].alternatives, [{ option: "*B*", optionHtml: "<em>B</em>" }]);
});

test("a round of a head other than HEAD (a PR not checked out) has no branch, unless it is given", async () => {
  const dir = await project();
  await appendBreadcrumbs(dir, [{ source: "default", question: "Mine?", answer: "Yes" }]);
  await writeFile(path.join(dir, "prompt.md"), "## One\n");
  await git(dir, ["checkout", "-q", "-b", "pr"]);
  await writeFile(path.join(dir, "a.txt"), "pr\n");
  await git(dir, ["commit", "-q", "-am", "pr"]);
  const prHead = (await git(dir, ["rev-parse", "HEAD"])).trim();
  await git(dir, ["checkout", "-q", "feat/decisions"]);
  const opts = { projectDir: dir, subject: "PR", base: "feat/decisions", head: prHead, aspectsFile: path.join(dir, "prompt.md"), followupFile: path.join(dir, "prompt.md") };

  const pr = await startReview({ ...opts, target: "pr-1" });
  assert.deepEqual(await loadDecisions(path.dirname(pr.dir), "01"), { branch: null, entries: [] }, "not feat/decisions' decisions");

  const named = await startReview({ ...opts, target: "pr-2", branch: "feat/decisions" });
  assert.deepEqual((await loadDecisions(path.dirname(named.dir), "01")).entries.map((e) => e.question), ["Mine?"]);
});
