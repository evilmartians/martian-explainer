import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.ts";
import { currentTarget, listRounds, loadReview, startReview } from "./review.ts";
import { THREADS_FILE } from "./threads.ts";

async function project() {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-"));
  await git(dir, ["init", "-q", "-b", "main"]);
  await git(dir, ["config", "user.email", "t@example.com"]);
  await git(dir, ["config", "user.name", "t"]);
  await writeFile(path.join(dir, "a.txt"), "one\ntwo\nthree\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "init"]);
  await writeFile(path.join(dir, "full.md"), "## One\n## Two\n");
  await writeFile(path.join(dir, "followup.md"), "## Addressed\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "prompts"]);
  const opts = { projectDir: dir, subject: "uncommitted changes", target: "uncommitted", base: "HEAD", head: "WORKTREE", aspectsFile: path.join(dir, "full.md"), followupFile: path.join(dir, "followup.md") };
  return { dir, opts };
}

test("rounds: full, then incremental since the previous snapshot, unchanged reopens, --full and --fresh", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "one\nTWO\nthree\n");

  const r1 = await startReview(opts);
  assert.equal(r1.round.id, "01");
  assert.equal(r1.round.kind, "full");
  assert.deepEqual(r1.aspects.map((a) => a.file), ["01-one.md", "02-two.md"]);
  assert.equal(currentTarget(dir), path.dirname(r1.dir));
  await writeFile(path.join(r1.dir, "aspects", "01-one.md"), "# One\n\nThe summary.\n\n---\n\ndetails\n");
  const thread = { id: 1, anchor: { kind: "line", file: "a.txt", side: "new", line: 2 }, messages: [{ id: 2, author: "user", text: "shout less", html: "", createdAt: "" }] };
  await writeFile(path.join(r1.dir, THREADS_FILE), JSON.stringify({ nextId: 3, threads: [thread] }));

  assert.equal((await startReview(opts)).unchanged, true, "same change again reopens round 01");

  await writeFile(path.join(dir, "a.txt"), "one\nTwo\nthree\nfour\n");
  const r2 = await startReview(opts);
  assert.equal(r2.round.id, "02");
  assert.equal(r2.round.kind, "incremental");
  assert.equal(r2.round.since, "01");
  assert.deepEqual(r2.aspects.map((a) => a.file), ["01-addressed.md"]);
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^-TWO$/m, "the incremental diff starts from round 01's snapshot");
  assert.doesNotMatch(inc, /^-two$/m);
  assert.match(await readFile(path.join(r2.dir, "full.patch"), "utf8"), /^-two$/m);
  const previous = await readFile(path.join(r2.dir, "previous.md"), "utf8");
  assert.match(previous, /Thread 01\/1 · a\.txt:2/);
  assert.match(previous, /shout less/);
  assert.match(previous, /The summary\./);

  await writeFile(path.join(r2.dir, "aspects", "01-addressed.md"), "# Addressed\n\n![shot](media/a.png)\n\n---\n");
  const review = await loadReview(path.dirname(r2.dir), "02", { full: true });
  assert.match(review.aspects[0].summaryHtml, /src="\/api\/media\/02\/a\.png"/, "media are served per round");
  assert.deepEqual(review.rounds.map((r) => r.id), ["01", "02"]);
  assert.equal(review.fullDiff?.length, 1);
  await writeFile(path.join(r1.dir, "aspects", "02-two.md"), "# Two\n\n[See](#why)\n\n---\n\n## Why\n");
  assert.match((await loadReview(path.dirname(r1.dir), "01", {})).aspects[1].summaryHtml, /href="\/aspects\/02-two\?round=01#why"/, "a past round keeps its round in #links");
  await writeFile(path.join(r1.dir, "aspects", "02-two.md"), "# Two\n");
  const skipped = await loadReview(path.dirname(r1.dir), "01", {});
  assert.deepEqual([skipped.aspects.map((a) => a.id), skipped.pending], [["01-one"], []], "an aspect with only its heading is written but not shown");
  assert.match((await loadReview(path.dirname(r2.dir), "02", {})).aspects[0].summaryHtml, /src="\/api\/media\/02\/a\.png"/);

  const r3 = await startReview({ ...opts, full: true });
  assert.equal(r3.round.kind, "full");
  assert.equal(r3.round.id, "03");

  const r4 = await startReview({ ...opts, fresh: true });
  assert.equal(r4.round.id, "01");
  assert.deepEqual(listRounds(path.dirname(r4.dir)), ["01"]);
  assert.equal((await git(dir, ["for-each-ref", "refs/mex/uncommitted/"])).trim().split("\n").length, 1);
});

test("a diff on stdin always gives a full round", async () => {
  const { dir, opts } = await project();
  const stdin = { ...opts, base: undefined, head: undefined, subject: "staged changes", target: undefined };
  const r1 = await startReview({ ...stdin, patch: "diff --git a/x b/x\n" });
  assert.equal(path.basename(path.dirname(r1.dir)), "staged-changes");
  const r2 = await startReview({ ...stdin, patch: "diff --git a/y b/y\n" });
  assert.equal(r2.round.kind, "full");
  assert.equal(r2.round.id, "02");
  assert.equal(existsSync(path.join(dir, ".mex", "reviews", "staged-changes", "02", "full.patch")), false);
});

test("reuse and clear manage the generated aspects and media of the latest round", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, "a.txt"), "changed\n");
  const { dir: round } = await startReview(opts);
  await writeFile(path.join(round, "aspects", "01-one.md"), "# One\n");
  await writeFile(path.join(round, "aspects", "02-two.md"), "# Two\n");
  await writeFile(path.join(round, "media", "shot.png"), "");

  // reuse keeps generated aspects, drops the ones the prompt no longer defines
  await writeFile(opts.aspectsFile, "## One\n## Three\n");
  await startReview({ ...opts, reuse: true });
  assert.deepEqual(await readdir(path.join(round, "aspects")), ["01-one.md"]);
  assert.deepEqual(await readdir(path.join(round, "media")), ["shot.png"]);

  await startReview({ ...opts, reuse: true, clear: true });
  assert.deepEqual(await readdir(path.join(round, "aspects")), []);
  assert.deepEqual(await readdir(path.join(round, "media")), []);

  await assert.rejects(startReview({ ...opts, projectDir: await mkdtemp(path.join(tmpdir(), "mex-")), reuse: true }), /Nothing to reuse/);
});

test("a round's source/ snapshot gives the full files, as for the fixture review", async () => {
  const fixture = path.resolve(import.meta.dirname, "../../fixtures/sample");
  for (const round of listRounds(fixture)) {
    const review = await loadReview(fixture, round, { full: true });
    for (const f of [...review.diff, ...(review.fullDiff ?? [])]) {
      if (f.status === "deleted") continue;
      assert.ok(f.lineCount, `round ${round}: ${f.path} has no source`);
    }
  }
});

test("the working tree snapshot includes untracked files, but not ignored ones, and leaves the index alone", async () => {
  const { dir, opts } = await project();
  await writeFile(path.join(dir, ".gitignore"), "ignored.txt\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "ignore"]);
  await writeFile(path.join(dir, "new.txt"), "brand new\n");
  await writeFile(path.join(dir, "ignored.txt"), "secret\n");
  const status = await git(dir, ["status", "--porcelain"]);

  const r1 = await startReview(opts);
  const patch = await readFile(path.join(r1.dir, "diff.patch"), "utf8");
  assert.match(patch, /^\+\+\+ b\/new\.txt$/m, "a change that is only an untracked file is still a change");
  assert.match(patch, /^\+brand new$/m);
  assert.doesNotMatch(patch, /ignored\.txt|\.mex/);
  assert.equal(await git(dir, ["status", "--porcelain"]), status, "new.txt is still untracked");
  const review = await loadReview(path.dirname(r1.dir), "01");
  assert.equal(review.diff.find((f) => f.path === "new.txt")?.lineCount, 1, "the file is readable from the snapshot");

  await writeFile(path.join(dir, "new.txt"), "brand new\nand more\n");
  const r2 = await startReview(opts);
  assert.equal(r2.round.kind, "incremental");
  const inc = await readFile(path.join(r2.dir, "diff.patch"), "utf8");
  assert.match(inc, /^\+and more$/m);
  assert.doesNotMatch(inc, /^\+brand new$/m, "the untracked file was part of round 01's snapshot");
});
