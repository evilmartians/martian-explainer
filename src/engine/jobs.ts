/**
 * The texts somebody has to write for a review, and how far each is. A job is
 * a slice, an answer, or the explanation of a question the user added to a
 * grill (an aspect too, once a host writes them itself); all have one life:
 *
 *   queued -> running -> accepted (saved, and not a job any more)
 *                 `----> failed -> queued again with `retry`
 *
 * What is missing is known from what is saved, so a job is only in memory:
 * whoever starts the runner again starts the jobs again.
 */
export type JobKind = "slice" | "answer" | "question";

export interface Job {
  kind: JobKind;
  round: string;
  /** What it is for: the id of the slice, or of the thread. */
  subject: string;
  status: "queued" | "running" | "failed";
  /** What is written so far. */
  text: string;
  /** What the writer does before it writes, in a few plain words. */
  activity?: string;
  /** Why it failed. */
  error?: string;
}

export interface JobSpec extends Pick<Job, "kind" | "round" | "subject"> {
  /** Writes the text and resolves with the whole of it; told what there is so far. Ends early when `signal` aborts. */
  write: (progress: Progress, signal: AbortSignal) => Promise<string>;
  /** Checks the text and saves it; what it throws is why the job failed. */
  accept: (text: string) => void;
}

export interface Progress {
  text: (soFar: string) => void;
  activity: (activity: string) => void;
}

export interface JobRunnerOptions {
  /** How many jobs of a kind run at once; absent: all of them. */
  limits?: Partial<Record<JobKind, number>>;
  /** A job was started, has written more, failed, or is done (then it is not in `list` any more). */
  onChange?: (job: Job) => void;
  /** The whole reason of a failure, for a log. */
  onError?: (job: Job, err: unknown) => void;
}

interface Entry {
  spec: JobSpec;
  job: Job;
  abort: AbortController;
}

/** A failure's reason is shown to the reviewer: one line of at most this many characters. */
const MAX_REASON = 200;

/**
 * Runs the jobs of a review. Jobs run side by side, within the limit of their
 * kind; those of one subject (the comments of a thread) one after another. A
 * failure is the job's own: it stays, with its reason, until it is retried or
 * another job for the same subject follows.
 */
export class JobRunner {
  private opts: JobRunnerOptions;
  private entries: Entry[] = [];
  /** Why nothing runs any more. */
  private stopped: string | undefined;

  constructor(opts: JobRunnerOptions = {}) {
    this.opts = opts;
  }

  /** Queues a job. One that failed for the same subject is over with it. */
  start(spec: JobSpec): Job {
    this.entries = this.entries.filter((e) => !(isFor(e, spec) && e.job.status === "failed"));
    const { kind, round, subject } = spec;
    const entry: Entry = { spec, job: { kind, round, subject, status: "queued", text: "" }, abort: new AbortController() };
    this.entries.push(entry);
    if (this.stopped) this.fail(entry, this.stopped);
    else this.next();
    return entry.job;
  }

  /** Runs a failed job again. Undefined when there is no job for the subject; one that has not failed goes on. */
  retry(of: Pick<Job, "kind" | "round" | "subject">): Job | undefined {
    const entry = this.entries.find((e) => isFor(e, of));
    if (entry?.job.status === "failed" && !this.stopped) {
      Object.assign(entry.job, { status: "queued", text: "", activity: undefined, error: undefined });
      entry.abort = new AbortController();
      this.opts.onChange?.(entry.job);
      this.next();
    }
    return entry?.job;
  }

  /**
   * A text that was written outside: by an agent the runner does not run.
   * It is accepted or refused (`accept` throws) like any other, and a job that
   * was to write it is over.
   */
  handIn(spec: Pick<JobSpec, "accept"> & { kind: JobKind | "aspect"; round: string; subject: string }, text: string) {
    spec.accept(text);
    for (const entry of this.entries.filter((e) => isFor(e, spec))) {
      this.remove(entry);
      entry.abort.abort();
      this.opts.onChange?.(entry.job);
    }
    this.next();
  }

  /** The jobs of a round that are not done, in the order they were started. */
  list(kind: JobKind, round: string): Job[] {
    return this.entries.filter((e) => e.job.kind === kind && e.job.round === round).map((e) => e.job);
  }

  /** A text is being written, or will be without anybody asking for it again. */
  working(kind: JobKind): boolean {
    return this.entries.some((e) => e.job.kind === kind && e.job.status !== "failed");
  }

  /** Nothing is written any more: what is not done has failed with `reason`. */
  stop(reason: string) {
    if (this.stopped) return;
    this.stopped = reason;
    for (const entry of this.entries) {
      if (entry.job.status === "failed") continue;
      entry.abort.abort();
      this.fail(entry, reason);
    }
  }

  private next() {
    if (this.stopped) return;
    const running = this.entries.filter((e) => e.job.status === "running");
    const seen: Entry[] = [];
    for (const entry of this.entries) {
      const { kind, status } = entry.job;
      const waits = seen.some((e) => isFor(e, entry.job)) || running.filter((e) => e.job.kind === kind).length >= (this.opts.limits?.[kind] ?? Infinity);
      seen.push(entry);
      if (status !== "queued" || waits) continue;
      running.push(entry);
      void this.run(entry);
    }
  }

  private async run(entry: Entry) {
    const { spec, job, abort } = entry;
    const current = () => entry.abort === abort && !abort.signal.aborted && this.entries.includes(entry);
    const tell = (change: Partial<Job>) => {
      if (!current()) return;
      Object.assign(job, change);
      this.opts.onChange?.(job);
    };
    tell({ status: "running" });
    try {
      const progress: Progress = {
        // An empty text: the writer went to look something up, and what it wrote before was not the text.
        // What it was doing stays on show until there are words to show instead.
        text: (soFar) => tell({ text: soFar, ...(soFar.trim() ? { activity: undefined } : {}) }),
        activity: (activity) => tell({ activity }),
      };
      // Not everything that writes ends when it is told to: nobody waits for it then.
      const aborted = new Promise<never>((_, reject) => abort.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
      const text = await Promise.race([spec.write(progress, abort.signal), aborted]);
      if (!current()) return;
      spec.accept(text);
      this.remove(entry);
      this.opts.onChange?.(job);
    } catch (err) {
      if (!current()) return;
      const message = (err instanceof Error ? err.message : String(err)).trim();
      this.opts.onError?.(job, err);
      this.fail(entry, message.split("\n")[0].slice(0, MAX_REASON));
      // As in `start`: the next one for the subject takes its place, and does not wait for a retry.
      if (this.entries.some((e) => e !== entry && isFor(e, job))) this.remove(entry);
    }
    this.next();
  }

  private fail(entry: Entry, error: string) {
    Object.assign(entry.job, { status: "failed", activity: undefined, error });
    this.opts.onChange?.(entry.job);
  }

  private remove(entry: Entry) {
    this.entries = this.entries.filter((e) => e !== entry);
  }
}

const isFor = (entry: Entry, of: { kind: string; round: string; subject: string }) => entry.job.kind === of.kind && entry.job.round === of.round && entry.job.subject === of.subject;
