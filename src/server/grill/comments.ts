import { renderInline } from "../../core/aspect.ts";
import { commentInfo, grillQuestions, grillStatus, parseQuestion, recommendationOf, summarize, type NewGrillQuestion } from "../../core/grill/questions.ts";
import { renderDescription } from "../../core/grill/render.ts";
import { hideGrillNotes, splitGrillNotes } from "../../core/grill/notes.ts";
import type { GrillQuestion, GrillThread } from "../../core/grill/types.ts";
import type { AgentEvent, CommentEvent, Thread, ThreadsState } from "../../core/types.ts";
import { Comments, HttpError } from "../comments.ts";

/** What "Accept recommendation" says in the chat of its question. */
export const AGREED = "I agree with the recommendation.";

/**
 * The comments of a grill: its threads are the open questions about the idea
 * (`ask`). A question is a thread from the start, discussed like any other;
 * the answer to a comment may note the user's decision, open further
 * questions, and say what the decision means for the others (see
 * core/grill/notes.ts). Everything else is the review's `Comments`.
 */
export class GrillComments extends Comments {
  /** "Find more questions": `asked` until a `mex wait` takes the event, `taken` until the agent's next `mex wait`, which means it is done looking. */
  private more: "asked" | "taken" | undefined;
  /** Who explains the questions the user adds (`explainWith`). */
  private explainer: ((threadId: number) => void) | null = null;
  /** The questions that are with the explainer: being explained, or it failed and can be retried. */
  private explaining = new Set<number>();

  /** `more`: how far "Find more questions" was when an earlier server stopped. */
  constructor(roundDir: string, opts: { finished?: boolean; more?: "asked" | "taken" } = {}) {
    super(roundDir, opts);
    this.more = opts.more;
    if (this.more === "asked") this.queueForAgent({ type: "more", questions: grillQuestions(this.threads).map(summarize) });
    // Rendered anew: a grill saved by an earlier version is shown as this one shows it.
    for (const { grill } of grillQuestions(this.threads)) {
      if (grill.description) grill.descriptionHtml = renderDescription(grill.description);
      if (grill.answer) grill.answerHtml = renderInline(grill.answer);
      if (grill.complexity) grill.complexity.html = renderInline(grill.complexity.text);
      for (const note of grill.context ?? []) note.html = renderInline(note.text);
    }
  }

  override state(): Omit<ThreadsState, "round" | "agent" | "finishTaken" | "failed"> {
    return { ...super.state(), ...(this.more ? { findingMore: this.more } : {}) };
  }

  /** A new open question: a thread nobody has said anything in yet. */
  ask(question: NewGrillQuestion, by: GrillQuestion["by"]): Thread {
    this.unfinished();
    const thread = this.addQuestion(question, by);
    if (by === "user") thread.grill!.unexplained = true;
    this.save();
    this.changed();
    return thread;
  }

  private addQuestion({ title, description }: NewGrillQuestion, by: GrillQuestion["by"]): Thread {
    const thread: Thread = {
      id: this.nextId++,
      anchor: { kind: "grill", title },
      messages: [],
      grill: { ...(description ? { description, descriptionHtml: renderDescription(description) } : {}), by },
    };
    this.threads.push(thread);
    return thread;
  }

  /**
   * From now on the questions the user adds go to `take`, which has them
   * explained, the ones an earlier server left unexplained first. With nobody
   * to take them (no agent runs the discussions) they stay as the user wrote them.
   * Options are of no use to a question that is decided or irrelevant: it is
   * explained only if it is open again.
   */
  explainWith(take: (threadId: number) => void) {
    this.explainer = take;
    this.changed();
  }

  /** After any change: it may have added a question to explain, or opened one again. */
  protected override changed() {
    if (this.explainer && !this.state().finished) {
      for (const thread of grillQuestions(this.threads)) {
        if (!thread.grill.unexplained || grillStatus(thread) !== "open" || this.explaining.has(thread.id)) continue;
        this.explaining.add(thread.id);
        this.explainer(thread.id);
      }
    }
    super.changed();
  }

  /** What the one who explains a question is told: the question and the others, as they are now. */
  toExplain(threadId: number) {
    const { question, others } = commentInfo(this.threads, threadId);
    return { explain: { id: threadId, title: this.question(threadId).anchor.title, ...question }, others };
  }

  /**
   * The explanation of a question the user added, written like the text of
   * `mex question`; what the user wrote stays, above it. Throws when the
   * options are not marked right, as `mex question` does, and when nothing is
   * recommended: the reply is then no explanation (a question back, say).
   * Dropped when the question was decided meanwhile.
   */
  explain(threadId: number, text: string) {
    this.unfinished();
    const thread = this.question(threadId);
    const { anchor, grill } = thread;
    if (grillStatus(thread) !== "open") {
      this.explaining.delete(threadId);
      return this.changed();
    }
    // The session also writes the chats, whose replies end with lines of notes: here they are not to be shown.
    const written = splitGrillNotes(text).text.trim();
    // The title is the user's: one written above the explanation is dropped.
    const { description } = parseQuestion(`# ${anchor.title}\n${written.replace(/^#\s.*(?:\n|$)/, "")}`);
    if (!description) throw new Error("the explanation is empty");
    if (!recommendationOf(description)) throw new Error("the explanation recommends nothing");
    grill.description = [grill.description, description].filter(Boolean).join("\n\n");
    grill.descriptionHtml = renderDescription(grill.description);
    delete grill.unexplained;
    this.explaining.delete(threadId);
    this.save();
    this.changed();
  }

  /**
   * "Find more questions": the agent that runs the grill (not the answerer,
   * which only discusses) is asked to look again, knowing the answers so far.
   * It adds what it finds with `mex question` and goes back to `mex wait`,
   * which is how the page learns that it is done. Asked once at a time.
   */
  findMore() {
    this.unfinished();
    if (this.more) return;
    this.more = "asked";
    this.queueForAgent({ type: "more", questions: grillQuestions(this.threads).map(summarize) });
    this.changed();
  }

  /** "Take up again": of a question another answer made irrelevant, or of one saved as left with no decision. */
  reopen(threadId: number): Thread {
    this.unfinished();
    const thread = this.question(threadId);
    delete thread.grill.skipped;
    delete thread.grill.irrelevant;
    this.save();
    this.changed();
    return thread;
  }

  /**
   * "Accept recommendation": the agent's recommendation becomes the answer at once. It is
   * also said in the question's chat, so that whoever answers there looks at
   * what the decision means for the other questions, as after any answer.
   */
  agree(threadId: number): Thread {
    this.unfinished();
    const thread = this.question(threadId);
    const recommended = recommendationOf(thread.grill.description);
    if (!recommended) throw new HttpError(400, `question ${threadId} has no recommendation to agree with`);
    // Only what the button is shown for: a second click, or one that crosses a decision just noted, changes nothing.
    if (grillStatus(thread) !== "open") throw new HttpError(409, `question ${threadId} is not open any more`);
    this.decide(thread, recommended);
    return this.comment(AGREED, { threadId });
  }

  /** The answers as the user wrote or edited them in the "Finish" dialog, by question id; an empty one takes the answer back. */
  setAnswers(answers: Record<string, string>) {
    this.unfinished();
    for (const [id, answer] of Object.entries(answers)) {
      const thread = grillQuestions(this.threads).find((t) => t.id === Number(id));
      if (thread) this.decide(thread, answer);
    }
    this.save();
    this.changed();
  }

  /** Once finished, the agent has the answers: what is changed after that it would never learn of. */
  private unfinished() {
    if (this.state().finished) throw new HttpError(409, "the grill is finished");
  }

  private question(threadId: number): GrillThread {
    const thread = grillQuestions(this.threads).find((t) => t.id === threadId);
    if (!thread) throw new HttpError(404, `no question ${threadId}`);
    return thread;
  }

  /**
   * The decision on a question as it is now; an empty one takes it back, and
   * with it what it meant for the others: the questions it made irrelevant
   * and the notes it left. A decision that is only changed leaves them: the
   * new wording mostly means the same for the others, and where it does not,
   * the reply that changes it says so (`@irrelevant 3: none`, a new
   * `@note`), and the "Finish" dialog shows which questions are irrelevant.
   * Answering a question left with no decision or an irrelevant one takes it
   * up again. The warning about its complexity was about the decision as it
   * was, so any change takes it away: the reply that makes the change warns
   * again when it still holds, and after an edit in the "Finish" dialog no
   * warning is better than one about another answer.
   */
  private decide(thread: GrillThread, answer: string | null) {
    const { id, grill } = thread;
    const text = answer?.trim();
    if (text !== grill.answer || grillStatus(thread) !== "answered") delete grill.complexity;
    if (text) {
      grill.answer = text;
      grill.answerHtml = renderInline(text);
      delete grill.skipped;
      delete grill.irrelevant;
      return;
    }
    delete grill.answer;
    delete grill.answerHtml;
    for (const { grill: other } of grillQuestions(this.threads)) {
      if (other.irrelevant?.by === id) delete other.irrelevant;
      if (other.context) other.context = other.context.filter((c) => c.by !== id);
      if (other.context?.length === 0) delete other.context;
    }
  }

  /** The reply to a question: the lines of the grill's notes it ends with are taken off and noted, the rest is the review's. */
  override answer(threadId: number, reply: string): Thread {
    const thread = grillQuestions(this.threads).find((t) => t.id === threadId);
    if (!thread) return super.answer(threadId, reply);
    const { text, answer, complexity, questions, irrelevant, context } = splitGrillNotes(reply);
    // Once finished, the agent has the list as it was then: a reply that comes after is shown, and notes nothing.
    if (this.state().finished) return super.answer(threadId, text);
    const other = (id: number) => grillQuestions(this.threads).find((t) => t.id === id && t !== thread)?.grill;
    if (answer !== undefined) this.decide(thread, answer);
    // A warning is about a decision: without one there is nothing to warn of.
    if (complexity && thread.grill.answer) thread.grill.complexity = { ...complexity, html: renderInline(complexity.text) };
    else if (complexity === null) delete thread.grill.complexity;
    // A question that is already on the list is not asked twice.
    for (const q of questions) if (!grillQuestions(this.threads).some((t) => t.anchor.title === q.title)) this.addQuestion(q, "agent");
    // The questions this decision makes moot; never the one being decided.
    for (const { id, reason } of irrelevant) {
      const grill = other(id);
      if (!grill) continue;
      if (reason) grill.irrelevant = { reason, by: thread.id };
      else delete grill.irrelevant;
    }
    // What this decision means for other questions: one note from this question on each, the latest.
    for (const { id, text: note } of context) {
      const grill = other(id);
      if (!grill) continue;
      const rest = (grill.context ?? []).filter((c) => c.by !== thread.id);
      grill.context = note ? [...rest, { text: note, html: renderInline(note), by: thread.id }] : rest;
      if (grill.context.length === 0) delete grill.context;
    }
    return super.answer(threadId, text);
  }

  override finish(note?: string) {
    // Whoever was asked for more questions is told to finish instead.
    this.more = undefined;
    this.queue = this.queue.filter((e) => e.type !== "more");
    super.finish(note);
  }

  override async wait(timeoutMs: number, signal?: AbortSignal): Promise<AgentEvent> {
    // The agent is back from looking for more questions.
    if (this.more === "taken") {
      this.more = undefined;
      this.changed();
    }
    const event = await super.wait(timeoutMs, signal);
    if (event.type === "more" && this.more) {
      this.more = "taken";
      this.changed(); // the page stops saying nobody heard it
    }
    return event;
  }

  override undeliver(event: AgentEvent) {
    if (event.type === "more") this.more = "asked";
    super.undeliver(event);
  }

  /** "Find more questions" goes out with the list as it is when the agent takes it: the user may have gone on answering. */
  override current<E extends AgentEvent>(event: E): E {
    if (event.type === "more") return { ...event, questions: grillQuestions(this.threads).map(summarize) };
    return super.current(event);
  }

  /** For a question also its description and answer, and the other questions. */
  protected override noted(thread: Thread): Partial<CommentEvent> {
    return { ...super.noted(thread), ...commentInfo(this.threads, thread.id) };
  }

  protected override hide(soFar: string): string {
    return hideGrillNotes(soFar);
  }

  protected override finishedInfo() {
    const questions = grillQuestions(this.threads).map(summarize);
    return questions.length > 0 ? { questions } : {};
  }
}
