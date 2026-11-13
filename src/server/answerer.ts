import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { loadDecisions } from "../core/decisions.ts";
import type { CommentEvent } from "../core/types.ts";
import type { Comments } from "./comments.ts";
import type { AgentSession, OpenSession } from "./session.ts";

/** Above this many characters the review is not put into the first message; the agent reads the files itself. */
const MAX_INLINE = 300_000;

/** A turn that takes longer than this has hung. */
const TURN_TIMEOUT_MS = 5 * 60_000;

export interface AnswererOptions {
  /** Opens the headless session: Claude Code or Codex. */
  open: OpenSession;
  /** Target directory with the rounds. */
  reviewDir: string;
  /** The reviewed project; the session runs there. */
  projectDir: string;
  model?: string;
  /** The session's stderr and the reason of a failure go here. */
  log: string;
  turnTimeoutMs?: number;
}

interface Job {
  comments: Comments;
  round: string;
  event: CommentEvent;
}

/**
 * Answers the comments of a review in a headless agent session of its own, so
 * that an answer shows up in the thread while it is being written: the main
 * agent's answer arrives whole, as one `mex answer` call. The session gets the
 * round (the diff, the aspects, the earlier discussion, the logged decisions)
 * once and then every comment as a message; its reply is the answer.
 *
 * When the session cannot be started or fails on a comment, that comment and
 * all later ones go back to the main agent's `mex wait`, for good.
 */
export class Answerer {
  private opts: AnswererOptions;
  private jobs: Job[] = [];
  private busy = false;
  private failed = false;
  private stopped = false;
  /** The running session and the review it was given. */
  private session: { agent: AgentSession; review: string } | null = null;

  constructor(opts: AnswererOptions) {
    this.opts = opts;
  }

  /** The comments of `round` are answered here from now on. */
  attach(comments: Comments, round: string) {
    if (this.failed || this.stopped) return;
    comments.answerWith((event) => {
      const job = { comments, round, event };
      if (this.failed || this.stopped) return comments.handBack(event);
      this.jobs.push(job);
      void this.work();
    });
  }

  /** Starts the session for `round` ahead of the first comment, so that the comment does not wait for it. */
  warm(round: string) {
    void this.work(round);
  }

  /** The review is over. */
  stop() {
    this.stopped = true;
    this.jobs = [];
    this.session?.agent.stop();
    this.session = null;
  }

  private async work(warmRound?: string) {
    if (this.busy || this.failed || this.stopped) return;
    this.busy = true;
    try {
      if (warmRound && this.jobs.length === 0) await this.sessionFor(warmRound);
      for (let job = this.jobs[0]; job && !this.stopped; job = this.jobs[0]) {
        const agent = await this.sessionFor(job.round);
        const text = await this.turn(agent, question(job.event), (soFar) => job.comments.draft(job.event.id, soFar));
        if (this.stopped) return;
        if (!text.trim()) throw new Error("the answer is empty");
        job.comments.answer(job.event.id, text.trim());
        this.jobs.shift();
      }
    } catch (err) {
      if (!this.stopped) this.fail(err as Error);
    } finally {
      this.busy = false;
    }
  }

  /** The session that knows `round` as it is now; a new one when the round was written further or is another one. */
  private async sessionFor(round: string): Promise<AgentSession> {
    const review = await reviewMessage(this.opts.reviewDir, round);
    if (this.stopped) throw new Error("stopped");
    if (this.session?.review === review) return this.session.agent;
    this.session?.agent.stop();
    const agent = this.opts.open({ cwd: this.opts.projectDir, instructions: INSTRUCTIONS, model: this.opts.model, log: this.opts.log });
    this.session = { agent, review };
    await this.turn(agent, review);
    return agent;
  }

  private turn(agent: AgentSession, text: string, onText?: (soFar: string) => void): Promise<string> {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the turn took too long")), this.opts.turnTimeoutMs ?? TURN_TIMEOUT_MS);
    });
    return Promise.race([agent.ask(text, onText), timeout]).finally(() => clearTimeout(timer));
  }

  private fail(err: Error) {
    this.failed = true;
    this.session?.agent.stop();
    this.session = null;
    const note = `mex: the streaming answerer failed, the agent answers the comments from here: ${err.message}`;
    console.error(note);
    try {
      appendFileSync(this.opts.log, note + "\n");
    } catch {
      // the log is a convenience
    }
    const jobs = this.jobs;
    this.jobs = [];
    for (const job of jobs) job.comments.handBack(job.event);
  }
}

const INSTRUCTIONS = `You answer a reviewer's questions about a code change. The reviewer reads an explanation of the change in a web UI and leaves comments on lines of the diff, on files and on passages of the explanation. The project is the current directory; you can read its files but never change anything.

The first message is the review: the change and its explanation. Each message after it is one comment, as JSON: {"id","anchor","text","history"}. \`anchor\` is one of: lines of the diff ({"kind":"line","file","side","line"}; \`side\` is \`old\` for deleted lines, \`new\` otherwise; a range of lines also has \`startSide\` and \`startLine\` and runs from there to \`side\`/\`line\` in the order of the unified diff, so it may start in deleted lines and end in added ones - read the whole range), a file as a whole ({"kind":"file","file"}), or a passage of the explanation ({"kind":"text","aspect","quote"}). \`history\` holds the earlier messages of the same thread.

Your whole reply is shown to the reviewer as the answer, as it is written. So write only the answer, in markdown: no preamble, nothing about what you are about to do. Answer from the review you were given when it is enough; look into the files only when the question needs it, and write nothing before you have looked. Answer concretely. Keep the answer short: three to five sentences, under 600 characters, unless the question asks for detail. If the question asks for a change to the code, do not make it; say what you would change and that changes are made after the review.`;

/** The first message: the round itself, so that most answers need no file reads. */
async function reviewMessage(reviewDir: string, round: string): Promise<string> {
  const roundDir = path.join(reviewDir, round);
  const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  const diff = read(path.join(roundDir, "diff.patch"));
  const aspectsDir = path.join(roundDir, "aspects");
  const aspects = existsSync(aspectsDir)
    ? readdirSync(aspectsDir)
        .filter((f) => f.endsWith(".md"))
        .sort()
        .map((f) => `<aspect id="${f.replace(/\.md$/, "")}">\n${read(path.join(aspectsDir, f))}\n</aspect>`)
        .join("\n")
    : "";
  const previous = read(path.join(roundDir, "previous.md"));
  const decisions = await decisionLog(reviewDir, round);
  const ready = "Reply with the single word: ready";
  if (diff.length + aspects.length + previous.length + decisions.length > MAX_INLINE) {
    return `The review is in ${roundDir}: read \`diff.patch\` (the change) and every file in \`aspects/\` (the explanation the reviewer reads) now${previous ? ", and `previous.md` (the previous round of this review)" : ""}. ${ready}`;
  }
  return [
    `The change under review:\n\n<diff>\n${diff}\n</diff>`,
    `The explanation of it that the reviewer reads:\n\n${aspects}`,
    previous && `The previous round of this review, which this one follows up on:\n\n<previous>\n${previous}\n</previous>`,
    decisions && `Decisions logged while the change was made:\n\n<decisions>\n${decisions}\n</decisions>`,
    ready,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The decisions the author's agent logged while making the change: they hold the reasons the code does not show. */
async function decisionLog(reviewDir: string, round: string): Promise<string> {
  try {
    const { entries } = await loadDecisions(reviewDir, round);
    return entries.map((e) => `- ${e.question} -> ${e.answer}${e.reason ? ` (${e.reason})` : ""}`).join("\n");
  } catch {
    return ""; // not a git project, or no log
  }
}

function question(event: CommentEvent): string {
  return JSON.stringify({ id: event.id, anchor: event.anchor, text: event.text, history: event.history });
}
