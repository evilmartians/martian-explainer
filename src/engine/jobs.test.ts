import { test } from "node:test";
import assert from "node:assert/strict";
import { JobRunner, type JobKind, type Progress } from "./jobs.ts";

/** A runner whose jobs are written by hand: `write(name)` finishes one, `fail(name)` fails it. */
function setup(limits?: Partial<Record<JobKind, number>>) {
  const running = new Map<string, { resolve: (text: string) => void; reject: (err: Error) => void; progress: Progress; signal: AbortSignal }>();
  const saved: string[] = [];
  const told: string[] = [];
  const runner = new JobRunner({ limits, onChange: (job) => told.push(`${job.subject} ${job.status} ${job.activity ?? job.text}`.trim()) });
  const spec = (name: string, subject = name, kind: JobKind = "answer") => ({
    kind,
    round: "01",
    subject,
    write: (progress: Progress, signal: AbortSignal) => new Promise<string>((resolve, reject) => running.set(name, { resolve, reject, progress, signal })),
    accept: (text: string) => {
      if (text === "bad") throw new Error("the text is bad\nin detail");
      saved.push(`${name}: ${text}`);
    },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  const write = async (name: string, text = "done") => (running.get(name)!.resolve(text), running.delete(name), settle());
  const fail = async (name: string, reason: string) => (running.get(name)!.reject(new Error(reason)), running.delete(name), settle());
  return { runner, running, saved, told, spec, write, fail };
}

test("jobs run side by side up to the limit of their kind, those of one subject in order", async () => {
  const { runner, running, saved, spec, write } = setup({ answer: 2 });
  runner.start(spec("a1", "a"));
  runner.start(spec("a2", "a"));
  runner.start(spec("b"));
  runner.start(spec("c"));
  runner.start(spec("slice", "slice", "slice"));
  assert.deepEqual([...running.keys()], ["a1", "b", "slice"]);
  await write("b");
  assert.deepEqual([...running.keys()], ["a1", "slice", "c"]);
  await write("a1");
  assert.deepEqual([...running.keys()], ["slice", "c", "a2"]);
  await write("a2");
  await write("c");
  assert.deepEqual(saved, ["b: done", "a1: done", "a2: done", "c: done"]);
  assert.deepEqual([runner.working("answer"), runner.working("slice"), runner.list("answer", "01")], [false, true, []]);
});

test("a failed job stays with its reason until it is retried, and does not hold up the others", async () => {
  const { runner, running, saved, spec, write, fail } = setup({ answer: 1 });
  const a = { kind: "answer", round: "01", subject: "a" } as const;
  runner.start(spec("a"));
  runner.start(spec("b"));
  await fail("a", "no login\nat length");
  assert.deepEqual(runner.list("answer", "01").map((j) => [j.subject, j.status, j.error]), [["a", "failed", "no login"], ["b", "running", undefined]]);
  await write("b");
  assert.equal(runner.working("answer"), false);
  assert.equal(runner.retry(a)!.status, "running");
  assert.equal(runner.retry(a)!.status, "running"); // a second click
  // What is written has to be accepted too.
  await write("a", "bad");
  assert.equal(runner.list("answer", "01")[0].error, "the text is bad");
  runner.retry(a);
  await write("a", "good");
  assert.deepEqual(saved, ["b: done", "a: good"]);
  assert.equal(runner.retry(a), undefined);
  // A new job for the subject takes the place of the failed one.
  runner.start(spec("a"));
  await fail("a", "again");
  runner.start(spec("a"));
  assert.deepEqual(runner.list("answer", "01").map((j) => j.status), ["running"]);
  assert.equal(running.size, 1);
});

test("what is written so far is told, and what the writer does until there are words", async () => {
  const { runner, running, told, spec, write } = setup();
  runner.start(spec("a"));
  const { progress } = running.get("a")!;
  progress.activity("Reading a.ts");
  progress.text("");
  progress.text("Bec");
  await write("a");
  progress.text("too late");
  assert.deepEqual(told, ["a running", "a running Reading a.ts", "a running Reading a.ts", "a running Bec", "a running Bec"]);
});

test("a text handed in from outside is checked like any other and ends the job that was to write it", async () => {
  const { runner, running, saved, spec } = setup();
  runner.start(spec("a"));
  const { signal } = running.get("a")!;
  assert.throws(() => runner.handIn(spec("a"), "bad"), /the text is bad/);
  assert.equal(signal.aborted, false);
  runner.handIn(spec("a"), "mine");
  assert.deepEqual([signal.aborted, runner.list("answer", "01"), saved], [true, [], ["a: mine"]]);
});

test("a stopped runner ends what runs, says why, and starts nothing", async () => {
  const { runner, running, spec } = setup({ answer: 1 });
  runner.start(spec("a"));
  runner.start(spec("b"));
  runner.stop("it is over");
  assert.equal(running.get("a")!.signal.aborted, true);
  runner.start(spec("c"));
  runner.retry({ kind: "answer", round: "01", subject: "a" });
  assert.deepEqual(runner.list("answer", "01").map((j) => [j.subject, j.status, j.error]), ["a", "b", "c"].map((s) => [s, "failed", "it is over"]));
  assert.equal(running.size, 1);
});

test("a job that fails gives way to the next one for its subject", async () => {
  const { runner, running, saved, spec, write, fail } = setup({ answer: 1 });
  runner.start(spec("a1", "a"));
  runner.start(spec("a2", "a"));
  await fail("a1", "no login");
  assert.deepEqual([...running.keys()], ["a2"]);
  assert.deepEqual(runner.list("answer", "01").map((j) => j.status), ["running"]);
  await write("a2");
  assert.deepEqual([saved, runner.working("answer"), runner.list("answer", "01")], [["a2: done"], false, []]);
});
