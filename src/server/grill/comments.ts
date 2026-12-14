import { renderInline, renderMarkdown } from "../../core/aspect.ts";
import { grillQuestions, recommendationOf, summarize, type NewGrillQuestion } from "../../core/grill/questions.ts";
import { hideGrillNotes, splitGrillNotes } from "../../core/grill/notes.ts";
import type { GrillQuestion, GrillThread } from "../../core/grill/types.ts";
import type { AgentEvent, CommentEvent, Thread, ThreadsState } from "../../core/types.ts";
import { Comments, HttpError } from "../comments.ts";

/** What "Agree" says in the chat of its question. */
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

  override state(): Omit<ThreadsState, "round" | "agent" | "finishTaken"> {
    return { ...super.state(), ...(this.more ? { findingMore: true } : {}) };
  }

  /** A new open question: a thread nobody has said anything in yet. */
  ask(question: NewGrillQuestion, by: GrillQuestion["by"]): Thread {
    const thread = this.addQuestion(question, by);
    this.save();
    this.changed();
    return thread;
  }

  private addQuestion({ title, description }: NewGrillQuestion, by: GrillQuestion["by"]): Thread {
    const thread: Thread = {
      id: this.nextId++,
      anchor: { kind: "grill", title },
      messages: [],
      grill: { ...(description ? { description, descriptionHtml: renderMarkdown(description) } : {}), by },
    };
    this.threads.push(thread);
    return thread;
  }

  /**
   * "Find more questions": the agent that runs the grill (not the answerer,
   * which only discusses) is asked to look again, knowing the answers so far.
   * It adds what it finds with `mex question` and goes back to `mex wait`,
   * which is how the page learns that it is done. Asked once at a time.
   */
  findMore() {
    if (this.more) return;
    this.more = "asked";
    this.queueForAgent({ type: "more", questions: grillQuestions(this.threads).map(summarize) });
    this.changed();
  }

  /** "No decision" on a question, or "Take up again": of one left like that, or of one another answer made irrelevant. */
  skip(threadId: number, skipped: boolean): Thread {
    const thread = this.question(threadId);
    if (skipped) thread.grill.skipped = true;
    else {
      delete thread.grill.skipped;
      delete thread.grill.irrelevant;
    }
    this.save();
    this.changed();
    return thread;
  }

  /**
   * "Agree": the agent's recommendation becomes the answer at once. It is
   * also said in the question's chat, so that whoever answers there looks at
   * what the decision means for the other questions, as after any answer.
   */
  agree(threadId: number): Thread {
    const thread = this.question(threadId);
    const recommended = recommendationOf(thread.grill.description);
    if (!recommended) throw new HttpError(400, `question ${threadId} has no recommendation to agree with`);
    this.decide(thread, recommended);
    return this.comment(AGREED, { threadId });
  }

  /** The answers as the user wrote or edited them in the "Finish" dialog, by question id; an empty one takes the answer back. */
  setAnswers(answers: Record<string, string>) {
    for (const [id, answer] of Object.entries(answers)) {
      const thread = grillQuestions(this.threads).find((t) => t.id === Number(id));
      if (thread) this.decide(thread, answer);
    }
    this.save();
    this.changed();
  }

  private question(threadId: number): GrillThread {
    const thread = grillQuestions(this.threads).find((t) => t.id === threadId);
    if (!thread) throw new HttpError(404, `no question ${threadId}`);
    return thread;
  }

  /**
   * The decision on a question as it is now; an empty one takes it back, and
   * with it what it meant for the others: the questions it made irrelevant
   * and the notes it left. Answering a question left with no decision or an
   * irrelevant one takes it up again.
   */
  private decide({ id, grill }: GrillThread, answer: string | null) {
    const text = answer?.trim();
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
    const { text, answer, questions, irrelevant, context } = splitGrillNotes(reply);
    const other = (id: number) => grillQuestions(this.threads).find((t) => t.id === id && t !== thread)?.grill;
    if (answer !== undefined) this.decide(thread, answer);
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
    if (event.type === "more" && this.more) this.more = "taken";
    return event;
  }

  override undeliver(event: AgentEvent) {
    if (event.type === "more") this.more = "asked";
    super.undeliver(event);
  }

  /** For a question also its description and answer, and the other questions. */
  protected override noted(thread: Thread): Partial<CommentEvent> {
    const question = grillQuestions([thread])[0];
    if (!question) return super.noted(thread);
    const { description, answer, context } = question.grill;
    return {
      ...super.noted(thread),
      question: { description, answer, ...(context ? { context: context.map((c) => c.text) } : {}) },
      others: grillQuestions(this.threads).filter((t) => t !== thread).map(summarize),
    };
  }

  protected override hide(soFar: string): string {
    return hideGrillNotes(soFar);
  }

  protected override finishedInfo() {
    const questions = grillQuestions(this.threads).map(summarize);
    return questions.length > 0 ? { questions } : {};
  }
}
