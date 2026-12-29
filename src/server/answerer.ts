import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { loadDecisions } from "../hosts/local/store/decisions.ts";
import type { CommentEvent } from "../core/types.ts";
import type { JobRunner, JobSpec, Progress } from "../engine/jobs.ts";
import type { Comments } from "./comments.ts";
import { SLICES_DIR } from "../core/slice.ts";
import { SILENCE_TIMEOUT_MS, askOrHang, type AgentSession, type OpenSession } from "./session.ts";

/** Above this many characters the review is not put into the first message; the agent reads the files itself. */
const MAX_INLINE = 300_000;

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
  /** Runs the answers. */
  jobs: JobRunner;
  /** Opens the headless session: one of `AGENTS`. */
  open: OpenSession;
  /** Target directory with the rounds. */
  reviewDir: string;
  /** The reviewed project; the session runs there. */
  projectDir: string;
  model?: string;
  /** The session's stderr goes here. */
  log: string;
  silenceTimeoutMs?: number;
  /** Default: the brief of a review. */
  brief?: Brief;
}

/**
 * Answers the comments of a review in headless agent sessions of its own, so
 * that an answer shows up in the thread while it is being written, and the
 * agent in the terminal is left to its work. A session gets the round (the
 * diff, the aspects, the earlier discussion, the logged decisions) once and
 * then comments as messages; its reply is the answer. Each answer is a job
 * (engine/jobs.ts): one that fails stays in its thread with the reason, until
 * the reviewer asks for it again.
 */
export class Answerer {
  private opts: AnswererOptions;
  private brief: Brief;
  /** The sessions that know a round and have nothing to do. One is kept; more were opened for comments that came at once. */
  private idle: Array<{ agent: AgentSession; review: string }> = [];
  /** A session is being told the round ahead of the first comment. */
  private warming: Promise<void> | null = null;
  private stopping = new AbortController();

  constructor(opts: AnswererOptions) {
    this.opts = opts;
    this.brief = opts.brief ?? REVIEW_BRIEF;
  }

  /** The comments of `round` are answered here from now on. */
  attach(comments: Comments, round: string) {
    comments.answerWith((event) => {
      this.run({
        kind: "answer",
        round,
        subject: String(event.id),
        message: () => this.brief.question(this.opts.reviewDir, round, comments.current(event)),
        accept: (text) => {
          if (!text.trim()) throw new Error("the answer is empty");
          comments.answer(event.id, text.trim());
        },
      });
    });
  }

  /** Has a session reply to a message, as a job. `message` is asked for when its turn comes, so that it tells how things are then. */
  run({ message, ...job }: Omit<JobSpec, "write"> & { message: () => Promise<string> }) {
    this.opts.jobs.start({ ...job, write: (progress, signal) => this.write(job.round, message, progress, signal) });
  }

  /** Gets a session ready for `round`, so that the first comment does not wait for it. */
  warm(round: string) {
    // One that answers now is ready after that.
    if (this.warming || this.opts.jobs.working("answer") || this.opts.jobs.working("question")) return;
    this.warming = this.take(round, this.stopping.signal)
      .then((session) => this.giveBack(session))
      // The first comment tries again, and says why when it cannot be answered.
      .catch((err) => void (this.stopping.signal.aborted || console.error(`mex: no session to answer comments yet: ${(err as Error).message}`)))
      .finally(() => (this.warming = null));
  }

  /** A session gets ready for the comments. */
  working(): boolean {
    return this.warming !== null;
  }

  /** The review is over, or another agent answers from now on. */
  stop() {
    this.stopping.abort();
    for (const { agent } of this.idle.splice(0)) agent.stop();
  }

  private async write(round: string, message: () => Promise<string>, progress: Progress, signal: AbortSignal): Promise<string> {
    await this.warming;
    const session = await this.take(round, signal);
    try {
      const reply = await this.turn(session.agent, await message(), signal, progress);
      this.giveBack(session);
      return reply;
    } catch (err) {
      // It is of no use after a failure: the next comment gets a new one.
      session.agent.stop();
      throw err;
    }
  }

  /** A session that knows `round` as it is now: an idle one, or a new one when there is none or the round was written further. */
  private async take(round: string, signal: AbortSignal) {
    const review = await this.brief.intro(this.opts.reviewDir, round);
    signal.throwIfAborted();
    const at = this.idle.findIndex((s) => s.review === review);
    if (at >= 0) return this.idle.splice(at, 1)[0];
    const agent = this.opts.open({ cwd: this.opts.projectDir, instructions: this.brief.instructions, model: this.opts.model, log: this.opts.log });
    try {
      await this.turn(agent, review, signal);
      return { agent, review };
    } catch (err) {
      agent.stop();
      throw err;
    }
  }

  /** The one that was used last is kept: it knows the round as it is now. */
  private giveBack(session: { agent: AgentSession; review: string }) {
    for (const { agent } of this.idle.splice(0)) agent.stop();
    if (this.stopping.signal.aborted) session.agent.stop();
    else this.idle.push(session);
  }

  private turn(agent: AgentSession, text: string, signal: AbortSignal, progress?: Progress): Promise<string> {
    return askOrHang(agent, text, this.opts.silenceTimeoutMs ?? SILENCE_TIMEOUT_MS, progress?.text, progress?.activity, signal);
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
