import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { loadDecisions } from "../core/decisions.ts";
import type { CommentEvent } from "../core/types.ts";
import type { Comments } from "./comments.ts";
import { SLICES_DIR } from "../core/slice.ts";
import { SILENCE_TIMEOUT_MS, askOrHang, type AgentSession, type OpenSession } from "./session.ts";

/** Above this many characters the review is not put into the first message; the agent reads the files itself. */
const MAX_INLINE = 300_000;

/** After this many failures in a row the answerer gives up. */
const MAX_FAILURES = 3;

/** A failure's reason is shown to the reviewer: one line of at most this many characters. */
const MAX_REASON = 200;

/**
 * What the session is told: who it is, what it answers about, and each
 * comment. The default is a review of a change; a grill has its own
 * (grill/brief.ts).
 */
export interface Brief {
  /** The session's system prompt. */
  instructions: string;
  /** The first message: what the comments are about. The session is opened anew when it changes. */
  intro: (reviewDir: string, round: string) => Promise<string>;
  /** A comment as the session gets it. */
  question: (reviewDir: string, round: string, event: CommentEvent) => Promise<string>;
}

export interface AnswererOptions {
  /** Opens the headless session: one of `AGENTS`. */
  open: OpenSession;
  /** Target directory with the rounds. */
  reviewDir: string;
  /** The reviewed project; the session runs there. */
  projectDir: string;
  model?: string;
  /** The session's stderr and the reason of a failure go here. */
  log: string;
  silenceTimeoutMs?: number;
  /** Default: the brief of a review. */
  brief?: Brief;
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
 * When the session cannot be started or fails on a comment, that comment goes
 * back to the main agent's `mex wait` and the next one gets a new session
 * (the failure may be passing: a lapsed login, a rate limit). After
 * `MAX_FAILURES` failures in a row the answerer gives up and all comments go
 * to the main agent. The reviewer is told either way (`Comments.handBack`,
 * `Comments.stopAnswering`).
 */
export class Answerer {
  private opts: AnswererOptions;
  private jobs: Job[] = [];
  private busy = false;
  /** Failures since the last answer. */
  private failures = 0;
  /** Why it gave up; undefined while it answers. */
  private off: string | undefined;
  private stopped = false;
  private attached = new Set<Comments>();
  /** The running session and the review it was given. */
  private session: { agent: AgentSession; review: string } | null = null;
  private brief: Brief;

  constructor(opts: AnswererOptions) {
    this.opts = opts;
    this.brief = opts.brief ?? REVIEW_BRIEF;
  }

  /** The comments of `round` are answered here from now on. */
  attach(comments: Comments, round: string) {
    if (this.off) return comments.stopAnswering(this.off);
    if (this.stopped) return;
    this.attached.add(comments);
    comments.answerWith((event) => {
      this.jobs.push({ comments, round, event });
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
    if (this.busy || this.off || this.stopped) return;
    this.busy = true;
    try {
      if (warmRound && this.jobs.length === 0) await this.attempt(() => this.sessionFor(warmRound));
      for (let job = this.jobs[0]; job && !this.stopped && !this.off; job = this.jobs[0]) {
        const failure = await this.attempt(async () => {
          const agent = await this.sessionFor(job.round);
          const text = await this.turn(
            agent,
            await this.brief.question(this.opts.reviewDir, job.round, job.comments.current(job.event)),
            (soFar) => job.comments.draft(job.event.id, soFar),
            (activity) => job.comments.activity(job.event.id, activity),
          );
          if (!text.trim()) throw new Error("the answer is empty");
          if (this.stopped) return;
          job.comments.answer(job.event.id, text.trim());
          // Only an answer counts: a session that starts but cannot answer has not recovered.
          this.failures = 0;
        });
        if (this.stopped) return;
        this.jobs.shift();
        if (failure) job.comments.handBack(job.event, failure);
      }
      if (this.off) this.giveUp(this.off);
    } finally {
      this.busy = false;
    }
  }

  /** Runs one step with the session. A failure costs the session (the next step opens a new one) and is returned as its reason. */
  private async attempt(step: () => Promise<unknown>): Promise<string | undefined> {
    try {
      await step();
      return undefined;
    } catch (err) {
      if (this.stopped) return undefined;
      this.session?.agent.stop();
      this.session = null;
      const reason = (err as Error).message.trim().split("\n")[0].slice(0, MAX_REASON);
      const last = ++this.failures >= MAX_FAILURES;
      if (last) this.off = reason;
      this.log(`mex: the streaming answerer failed${last ? " again and gave up, the agent answers the comments from here" : ", the agent answers this comment"}: ${(err as Error).message}`);
      return reason;
    }
  }

  /** Hands every waiting comment, and all later ones, to the main agent. */
  private giveUp(reason: string) {
    const jobs = this.jobs;
    this.jobs = [];
    for (const job of jobs) job.comments.handBack(job.event, reason);
    for (const comments of this.attached) comments.stopAnswering(reason);
    this.attached.clear();
  }

  private log(note: string) {
    console.error(note);
    try {
      appendFileSync(this.opts.log, note + "\n");
    } catch {
      // the log is a convenience
    }
  }

  /** The session that knows `round` as it is now; a new one when the round was written further or is another one. */
  private async sessionFor(round: string): Promise<AgentSession> {
    const review = await this.brief.intro(this.opts.reviewDir, round);
    if (this.stopped) throw new Error("stopped");
    if (this.session?.review === review) return this.session.agent;
    this.session?.agent.stop();
    const agent = this.opts.open({ cwd: this.opts.projectDir, instructions: this.brief.instructions, model: this.opts.model, log: this.opts.log });
    this.session = { agent, review };
    await this.turn(agent, review);
    return agent;
  }

  private turn(agent: AgentSession, text: string, onText?: (soFar: string) => void, onActivity?: (activity: string) => void): Promise<string> {
    return askOrHang(agent, text, this.opts.silenceTimeoutMs ?? SILENCE_TIMEOUT_MS, onText, onActivity);
  }
}

const INSTRUCTIONS = `You answer a reviewer's questions about a code change. The reviewer reads an explanation of the change in a web UI and leaves comments on lines of the diff, on files, on passages of the explanation and on the decisions logged while the change was made. The project is the current directory; you can read its files but never change anything.

The first message is the review: the change and its explanation. Each message after it is one comment, as JSON: {"id","anchor","text","history"}. \`anchor\` is one of: lines of the diff ({"kind":"line","file","side","line"}; \`side\` is \`old\` for deleted lines, \`new\` otherwise; a range of lines also has \`startSide\` and \`startLine\` and runs from there to \`side\`/\`line\` in the order of the unified diff, so it may start in deleted lines and end in added ones - read the whole range; in a follow-up round the lines may be ones the diff you were given does not have, as the reviewer also reads the whole change, which is \`full.patch\` in the round's directory: a line of the \`new\` side is that line of the file as it is now, so read the file, and an anchor with \`"patch":"full"\` is read in \`full.patch\`, not in the diff: its deleted lines are numbered as there, and a range has the deleted lines that patch has between its ends), a file as a whole ({"kind":"file","file"}), a passage of the explanation ({"kind":"text","aspect","quote"}; \`before\`, when there is one, is the text right before the quoted words as the page shows it: the same words may come more than once in that text, and it tells which of them are meant), or a logged decision ({"kind":"decision","decision","question"}: the decision as a whole, or with \`quote\` that passage of it, with \`before\` as above; such a comment also has \`decision\`, the logged decision in full: what was decided, why, the options not taken, the files it shaped). \`history\` holds the earlier messages of the same thread, and \`changes\`, when there are any, the changes to the code this thread has noted so far, each with its \`id\` (see below).

Your whole reply is shown to the reviewer as the answer, as it is written. So write only the answer, in markdown: no preamble, nothing about what you are about to do. Answer from the review you were given when it is enough; look into the files only when the question needs it, and write nothing before you have looked. Answer concretely. Keep the answer short: three to five sentences, under 600 characters, unless the question asks for detail.

The reviewer may ask for a change to the code: "rename this", "this should also handle X", "let's drop it". Do not make it: changes are made after the review, by the agent that wrote the code, from the final note the reviewer sends when the review is finished. Say in a sentence what would change and that it is noted for the final note, then end the reply with a line of its own for each change asked for:

@change: <the change, as an instruction to that agent>

These lines are not shown in the thread; each becomes an item in the draft of the reviewer's final note. Write one so that it stands on its own, without the thread: what to do and where (the file, the function), in one or two sentences on a single line, with everything the reviewer specified and nothing they did not ask for. Two things asked for are two lines. Write a line only for a change the reviewer asks for: not for a question, a doubt, or an idea of yours they have not agreed to.

A comment's \`changes\` are already noted: do not write them again. When the reviewer adjusts one of them, reword it by its \`id\` with the whole of it, \`@change 2: <the change as it is now>\`; when they take one back, \`@change 2: none\`. Anything else they ask for is a new \`@change:\` line.`;

/** The first message: the round itself, so that most answers need no file reads. */
async function reviewMessage(reviewDir: string, round: string): Promise<string> {
  return `${await reviewContext(reviewDir, round)}\n\nReply with the single word: ready`;
}

/**
 * A round for a headless session: the change, its explanation, the pages that
 * answer the reviewer's questions, the previous round, the logged decisions.
 * A round too large for one message is named instead, for the session to read.
 */
export async function reviewContext(reviewDir: string, round: string): Promise<string> {
  const roundDir = path.join(reviewDir, round);
  // A file that is not there or cannot be read is left out: one such page must not take the rest away.
  const read = (file: string) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  };
  const diff = read(path.join(roundDir, "diff.patch"));
  // An incremental round: its Code page also shows the whole change, and takes comments there.
  const whole = existsSync(path.join(roundDir, "full.patch"));
  const files = (dir: string, tag: string) =>
    existsSync(path.join(roundDir, dir))
      ? readdirSync(path.join(roundDir, dir))
          // only what can be read: a directory of such a name is not a page
          .filter((f) => f.endsWith(".md") && statSync(path.join(roundDir, dir, f), { throwIfNoEntry: false })?.isFile())
          .sort()
          .map((f) => `<${tag} id="${f.replace(/\.md$/, "")}">\n${read(path.join(roundDir, dir, f))}\n</${tag}>`)
          .join("\n")
      : "";
  const aspects = files("aspects", "aspect");
  const slices = files(SLICES_DIR, "page");
  const previous = read(path.join(roundDir, "previous.md"));
  const decisions = await decisionLog(reviewDir, round);
  if (diff.length + aspects.length + slices.length + previous.length + decisions.length > MAX_INLINE) {
    return `The review is in ${roundDir}: read \`diff.patch\` (${whole ? "the changes since the previous round; `full.patch` is the whole change" : "the change"}) and every file in \`aspects/\` (the explanation the reviewer reads) now${slices ? `, and those in \`${SLICES_DIR}/\` (the slices: pages about one part of the change each, or that answer a question of the reviewer's)` : ""}${previous ? ", and `previous.md` (the previous round of this review)" : ""}.`;
  }
  return [
    `The change under review${whole ? " (the changes since the previous round)" : ""}:\n\n<diff>\n${diff}\n</diff>`,
    whole && `The whole change as of this round is in ${path.join(roundDir, "full.patch")}: read it when a comment is on a line the diff above does not have.`,
    `The explanation of it that the reviewer reads:\n\n${aspects}`,
    slices && `The slices of the review: pages about one part of the change each (its \`@slice\` lines name the part), or that answer a question of the reviewer's; a comment on the text of one has the page's id as its \`aspect\`:\n\n${slices}`,
    previous && `The previous round of this review, which this one follows up on:\n\n<previous>\n${previous}\n</previous>`,
    decisions && `Decisions logged while the change was made:\n\n<decisions>\n${decisions}\n</decisions>`,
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

/** A comment as the session gets it. One on a decision carries the decision in full: the review lists the decisions in a line each. */
async function question(reviewDir: string, round: string, event: CommentEvent): Promise<string> {
  const { id, anchor, text, history, changes } = event;
  return JSON.stringify({ id, anchor, text, history, changes, ...(anchor.kind === "decision" ? { decision: await loggedDecision(reviewDir, round, anchor.decision) } : {}) });
}

/** The decision with this id as it was logged; undefined when the log no longer has it (the anchor still tells its question). */
async function loggedDecision(reviewDir: string, round: string, id: string) {
  try {
    const entry = (await loadDecisions(reviewDir, round)).entries.find((e) => e.id === id);
    if (!entry) return undefined;
    const { source, question, answer, reason, files, details } = entry;
    return { source, question, answer, reason, alternatives: entry.alternatives?.map(({ option, note }) => ({ option, note })), files, details };
  } catch {
    return undefined; // not a git project, or no log
  }
}

const REVIEW_BRIEF: Brief = { instructions: INSTRUCTIONS, intro: reviewMessage, question };
