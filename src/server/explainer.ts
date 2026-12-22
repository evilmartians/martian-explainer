import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MEDIA_DIR } from "../core/aspect.ts";
import { nextSliceNumber, readProposal } from "../hosts/local/store/proposal.ts";
import { type ProposedSlice } from "../core/proposal.ts";
import { SLICES_DIR, formatSliceFile, sliceId, replyParts } from "../core/slice.ts";
import type { Job, JobRunner, Progress } from "../engine/jobs.ts";
import { reviewContext } from "./answerer.ts";
import { SILENCE_TIMEOUT_MS, askOrHang, type OpenSession } from "./session.ts";

export interface ExplainerOptions {
  /** Writes the slices. */
  jobs: JobRunner;
  /** Opens the headless session: Claude Code or Codex. */
  open: OpenSession;
  /** Target directory with the rounds. */
  reviewDir: string;
  /** Where the session for a question on `round` runs: the reviewed project. */
  cwd: (round: string) => string;
  model?: string;
  /** The session's stderr goes here. */
  log: string;
  /** The slices asked for that an earlier server did not finish: they are written from the start. */
  asked?: AskedSlice[];
  /** The slices asked for that are not saved yet have changed; told before one is started. */
  onAsked?: (asked: AskedSlice[]) => void;
  /** A page was saved as a file of its round. */
  onSaved?: () => void;
  silenceTimeoutMs?: number;
}

/** A slice the reviewer asked for with "+". */
export interface AskedSlice {
  id: string;
  round: string;
  question: string;
}

interface Slice {
  id: string;
  round: string;
  question: string;
  /** The reviewer asked for it; the others the agent named. */
  asked?: boolean;
  /** Of a slice the agent named: what it is called until its writer has given it a title. */
  title?: string;
}

/** A slice that is not a file yet: it is being written, or writing it failed. */
export interface SliceJob extends Slice {
  status: "writing" | "failed";
  /** The agent's reply so far. */
  reply: string;
  activity?: string;
  error?: string;
}

/**
 * Writes the slices: the ones the agent named for the round (`mex slices`) and
 * the ones the reviewer asks for with "+". Each gets a headless agent session
 * of its own, which is given the round and the question and replies with the
 * slice: its part of the diff and its page. The reply is shown while it is
 * being written and saved as `slices/<id>.md` when it is complete. Separate
 * from the answerer's session, so comments are answered meanwhile, and several
 * slices are worked on at once.
 */
export class Explainer {
  private opts: ExplainerOptions;
  /** What is being written, by job: what a `Job` does not say of a slice. */
  private slices = new Map<string, Slice>();

  constructor(opts: ExplainerOptions) {
    this.opts = opts;
    for (const { id, round, question } of opts.asked ?? []) {
      if (!this.saved(round).includes(id)) this.start({ id, round, question, asked: true });
    }
  }

  private start(slice: Slice): SliceJob {
    this.slices.set(key(slice), slice);
    if (slice.asked) this.tellAsked();
    const job = this.opts.jobs.start({
      kind: "slice",
      round: slice.round,
      subject: slice.id,
      write: (progress, signal) => this.write(slice, progress, signal),
      accept: (reply) => this.save(slice, reply),
    });
    return shown(slice, job);
  }

  private tellAsked() {
    this.opts.onAsked?.([...this.slices.values()].filter((s) => s.asked).map(({ id, round, question }) => ({ id, round, question })));
  }

  /** Starts writing the slice for `question`; it is listed from now on. */
  ask(round: string, question: string): SliceJob {
    const number = nextSliceNumber(path.join(this.opts.reviewDir, round), this.pending(round).map((j) => j.id));
    return this.start({ id: sliceId(number, question), round, question, asked: true });
  }

  /**
   * Starts writing the slices named for `round` that are neither written nor being written: when they
   * are named, and again when a server starts on a round whose slices an earlier one did not finish.
   * One that failed here stays failed until it is asked for again.
   */
  propose(round: string) {
    const saved = this.saved(round);
    for (const { id, title, question } of this.proposed(round)) {
      if (!saved.includes(id) && !this.slices.has(key({ round, id }))) this.start({ id, round, question, title });
    }
  }

  private proposed(round: string): ProposedSlice[] {
    return readProposal(path.join(this.opts.reviewDir, round)).slices;
  }

  /** Writes a failed page again. */
  retry(round: string, id: string): SliceJob | undefined {
    const job = this.opts.jobs.retry({ kind: "slice", round, subject: id });
    const slice = this.slices.get(key({ round, id }));
    return job && slice && shown(slice, job);
  }

  /** The pages of `round` that are not files yet, in the order they were asked for. */
  pending(round: string): SliceJob[] {
    return this.opts.jobs.list("slice", round).flatMap((job) => {
      const slice = this.slices.get(key({ round, id: job.subject }));
      return slice ? [shown(slice, job)] : [];
    });
  }

  private saved(round: string): string[] {
    const dir = path.join(this.opts.reviewDir, round, SLICES_DIR);
    return existsSync(dir) ? readdirSync(dir).map((f) => f.replace(/\.md$/, "")) : [];
  }

  /** Each page has a session of its own. */
  private async write(slice: Slice, progress: Progress, signal: AbortSignal): Promise<string> {
    const message = await this.message(slice);
    signal.throwIfAborted();
    const session = this.opts.open({ cwd: this.opts.cwd(slice.round), instructions: INSTRUCTIONS, model: this.opts.model, log: this.opts.log });
    try {
      return await askOrHang(session, message, this.opts.silenceTimeoutMs ?? SILENCE_TIMEOUT_MS, progress.text, progress.activity, signal);
    } finally {
      session.stop();
    }
  }

  private save(slice: Slice, reply: string) {
    const { title, refs, body } = replyParts(reply);
    if (!body.trim()) throw new Error("the page is empty");
    const dir = path.join(this.opts.reviewDir, slice.round, SLICES_DIR);
    mkdirSync(dir, { recursive: true });
    // The file is the page from here on. Written whole: a server that is killed here leaves no half of it.
    const file = path.join(dir, `${slice.id}.md`);
    writeFileSync(`${file}.tmp`, formatSliceFile({ title: title || slice.title || "", question: slice.question, refs, body }));
    renameSync(`${file}.tmp`, file);
    this.slices.delete(key(slice));
    if (slice.asked) this.tellAsked();
    this.opts.onSaved?.();
  }

  private async message(job: Slice): Promise<string> {
    const mediaDir = path.join(this.opts.reviewDir, job.round, MEDIA_DIR);
    const media = existsSync(mediaDir) ? readdirSync(mediaDir) : [];
    const proposed = this.proposed(job.round);
    const mine = proposed.find((p) => p.id === job.id);
    return [
      await reviewContext(this.opts.reviewDir, job.round),
      media.length > 0 && `Screenshots and recordings saved for this review, which a page can show as \`![what it shows](media/<name>)\`: ${media.join(", ")}`,
      mine
        ? `The change was split into these parts, to be reviewed one by one, and each gets a page like yours:\n\n${proposed.map((p) => `- ${p.title}: ${p.question}${p === mine ? " (yours)" : ""}`).join("\n")}\n\n` +
          `Write the page of the part "${mine.title}". Its \`@slice\` lines must name everything of the change that belongs to this part, and nothing that clearly belongs to another one: together the parts are to cover the whole change. What it is to explain:\n\n<question>\n${job.question}\n</question>`
        : `The reviewer's question, to answer with a page:\n\n<question>\n${job.question}\n</question>`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

}

const key = (slice: { round: string; id: string }) => `${slice.round}/${slice.id}`;

const shown = (slice: Slice, { status, text, activity, error }: Job): SliceJob => ({ ...slice, status: status === "failed" ? "failed" : "writing", reply: text, activity, error });

const INSTRUCTIONS = `You write one page of a code review tool. A reviewer is reading a code change and its explanation in a web UI and has asked a question; your reply is a new page of that UI which answers it. The project is the current directory; you can read its files but never change anything.

The message holds the review (the change, the explanation the reviewer has already read, earlier pages like yours) and then the question. The question may be about the change, or about code the change only touches: how something works, where it is used, what would break.

Investigate before you write. Read whatever the answer depends on, beyond the diff too: the definitions, the callers, the tests, the configuration. Try hard to get the answer right and complete: follow the code until you know, do not guess from names. Write nothing while you investigate: only your last reply is kept, and the whole of it is the page.

The reply is markdown. Its first line is \`# <title>\`, the subject of the question in at most five words (it names the page in the list of the review's pages). Right after it come the \`@slice\` lines, then the page.

The \`@slice\` lines say which part of the change the page is about; the reviewer gets that part as a diff of its own next to the page, to review it apart from the rest. One line for each piece: \`@slice path/to/file.ts:12-40\` for the changes in those lines of a file (line numbers of the new version of the file, of the old one for a deleted file), \`@slice path/to/file.ts\` for everything the change does to the file. Name all of the change that the question is about, and only that: every file and every range that belongs to it, also the ones the page does not discuss (its tests, its configuration). When the question is not about a part of the change (how something works, where it is used), write no \`@slice\` line.

- Answer first: the opening paragraph answers the question directly, in two to four sentences. A reader who stops there has the answer; the rest of the page shows why it is so.
- Then explain in the order that makes it easiest to follow, not in file order. Use \`##\` sections when the page is longer than a screen. As long as the question needs and no longer: no restating the question, no preamble, no praise, no closing summary, no sentence the reader learns nothing from.
- Write the name of a file as its path from the project root, in backticks, with the lines when you mean a place in it: \`src/server/index.ts\`, \`src/server/index.ts:120-140\`. Such a name is a link that opens the file beside the page.
- Be concrete: the names of functions, types, routes, tables, files, real values. Say what you could not establish instead of inventing it.
- Show the code you talk about, by reference and never by pasting, each reference on a line of its own right after the sentence that introduces it:
  - \`@diff path/to/file.ts:12-40\` shows that part of the change as a diff (line numbers of the new version of the file, of the old one for a deleted file; no range: the whole diff of the file). The reviewer can comment on its lines. Use it for code this change adds, changes or removes.
  - \`@code path/to/file.ts:12-40\` shows those lines of the file as it is now, changed or not (no range: the whole file). Use it for the code around the change: what calls it, what it calls, what it is compared with.
  A reference may be as long as the explanation needs: a whole function, a whole component, a whole file. Never cut code down to a few lines when the reader has to see all of it to follow; equally, show no code the text does not talk about. Take the line numbers from the files you have read, not from memory.
- A fenced code block is only for code that exists nowhere in the project: an example of a call, an alternative you suggest, a command to run, sample data.
- Draw a diagram where the text describes a structure or an order of steps that is hard to hold in the head: which part calls which, what happens in what order between several parties, how records relate, the states something goes through. Write it as a fenced \`mermaid\` block (\`flowchart\`, \`sequenceDiagram\`, \`erDiagram\` or \`stateDiagram-v2\`) right after the sentence it illustrates, with labels of a few words and no colours or styling. Draw only what you have read in the code.
- Use a table for the same facts about several things: before and after, the cases and what happens in each, the callers and what each passes.
- Show a screenshot or a recording when the message lists one that answers part of the question: \`![what it shows](media/<name>)\` on a line of its own. Reference only files the message lists.

The reviewer may ask for a change to the code. Do not make it and do not promise it: describe on the page what would have to change and where, and what it would affect.`;
