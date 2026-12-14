import { writeFileSync } from "node:fs";
import path from "node:path";
import { renderInline, renderMarkdown } from "../core/aspect.ts";
import { applyChangeEdits, hideNotes, readThreadsFile, splitNotes, THREADS_FILE, type ThreadsFile } from "../core/threads.ts";
import { questionsOf, recommendationOf, summarize, type NewQuestion } from "../core/grillQuestion.ts";
import type { AgentEvent, Anchor, CommentEvent, Draft, Message, QuestionState, Thread, ThreadsState } from "../core/types.ts";

/** What "Agree" says in the chat of its question. */
export const AGREED = "I agree with the recommendation.";

/** How long after its last `mex wait` the agent still counts as connected. */
const AGENT_CONNECTED_MS = 90_000;

/** The UI hears about an answer being written at most this often. */
const DRAFT_INTERVAL_MS = 80;

/**
 * The comment threads of one round plus the queue of events for the agent.
 * The UI adds user messages, `mex wait` drains the queue, `mex answer` adds
 * agent messages. Threads are saved to the round's `threads.json` on every
 * change and loaded from it on start; questions left without an answer are
 * queued for the agent again.
 *
 * With a streaming answerer (`answerWith`) the comments go to it instead of
 * the queue, and what it has written so far reaches the UI through `draft`.
 * The agent still gets `finished`, the comments the answerer hands back, and
 * all of them once the answerer has given up (`stopAnswering`).
 *
 * In a grill the threads are its open questions (`ask`): a question is a
 * thread from the start, discussed like any other, and the answer to a
 * comment may note the user's decision and open further questions.
 */
export class Comments {
  private threads: Thread[];
  private nextId: number;
  private queue: AgentEvent[] = [];
  private waiters: Array<(e: AgentEvent) => void> = [];
  private lastWait = 0;
  private expiry: NodeJS.Timeout | null = null;
  private finished = false;
  private note: string | undefined;
  private listeners: Array<() => void> = [];
  private answerer: ((event: CommentEvent) => void) | null = null;
  /** Why the answerer handed back the last comment of a thread, by thread id; until it is answered. */
  private unstreamed = new Map<number, string>();
  private streamingOff: string | undefined;
  /** "Find more questions": `asked` until a `mex wait` takes the event, `taken` until the agent's next `mex wait`, which means it is done looking. */
  private more: "asked" | "taken" | undefined;
  /** Answers in progress, by thread: what is written, or what the answerer is doing before it writes. */
  private drafts = new Map<number, { text: string; activity?: string }>();
  /** The threads whose draft the UI has not been told the latest of. */
  private staleDrafts = new Set<number>();
  private draftTimer: NodeJS.Timeout | null = null;
  private draftListeners: Array<(draft: Draft) => void> = [];
  private roundDir: string;

  constructor(roundDir: string) {
    this.roundDir = roundDir;
    ({ threads: this.threads, nextId: this.nextId, note: this.note } = readThreadsFile(roundDir));
    for (const t of this.threads) {
      const last = t.messages.at(-1);
      if (last?.author !== "user") continue;
      const history = t.messages.slice(0, -1).map((m) => ({ author: m.author, text: m.text }));
      this.queue.push({ type: "comment", id: t.id, anchor: t.anchor, text: last.text, history, ...this.noted(t) });
    }
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  onDraft(listener: (draft: Draft) => void) {
    this.draftListeners.push(listener);
  }

  /** From now on comments go to `take` (the streaming answerer), the ones already queued first. */
  answerWith(take: (event: CommentEvent) => void) {
    this.answerer = take;
    const queued = this.queue.filter((e) => e.type === "comment");
    this.queue = this.queue.filter((e) => e.type !== "comment");
    queued.forEach(take);
    this.changed();
  }

  /** The answerer could not answer `event` because of `reason`: the agent's `mex wait` gets it. */
  handBack(event: CommentEvent, reason: string) {
    this.unstreamed.set(event.id, reason);
    this.drafts.set(event.id, { text: "" });
    this.emitDraft(event.id);
    this.drafts.delete(event.id);
    this.queueForAgent(event);
    this.changed();
  }

  /** The answerer gave up because of `reason`: from now on every comment goes to the agent's `mex wait`. */
  stopAnswering(reason: string) {
    this.answerer = null;
    this.streamingOff = reason;
    this.changed();
  }

  /** What the answerer has written so far in reply to thread `threadId`; empty when it starts over. */
  draft(threadId: number, text: string) {
    // What it was doing stays on show until there are words to show instead.
    this.drafts.set(threadId, text.trim() ? { text } : { text, activity: this.drafts.get(threadId)?.activity });
    this.draftChanged(threadId);
  }

  /** What the answerer is doing before it writes its reply to thread `threadId`: `Reading src/a.ts`. */
  activity(threadId: number, activity: string) {
    this.drafts.set(threadId, { text: this.drafts.get(threadId)?.text ?? "", activity });
    this.draftChanged(threadId);
  }

  private draftChanged(threadId: number) {
    this.staleDrafts.add(threadId);
    this.draftTimer ??= setTimeout(() => {
      this.draftTimer = null;
      for (const id of this.staleDrafts) this.emitDraft(id);
      this.staleDrafts.clear();
    }, DRAFT_INTERVAL_MS);
  }

  /** Everything but the agent's state, which is the server's to tell (see agentWatch.ts). */
  state(): Omit<ThreadsState, "round" | "agent" | "finishTaken"> {
    return {
      threads: this.threads,
      agentConnected: this.agentConnected(),
      finished: this.finished,
      note: this.note,
      readOnly: false,
      ...(this.unstreamed.size > 0 ? { unstreamed: Object.fromEntries(this.unstreamed) } : {}),
      ...(this.streamingOff ? { streamingOff: this.streamingOff } : {}),
      ...(this.more ? { findingMore: true } : {}),
    };
  }

  agentConnected(): boolean {
    return this.answerer !== null || this.agentWaiting();
  }

  /** The agent is in its `mex wait` loop, whoever answers the comments. */
  agentWaiting(): boolean {
    return Date.now() - this.lastWait < AGENT_CONNECTED_MS;
  }

  /** When `mex wait` was last called; 0 = never. */
  waitedAt(): number {
    return this.lastWait;
  }

  /** A new user comment; starts a thread when `threadId` is absent. */
  comment(text: string, target: { anchor: Anchor } | { threadId: number }): Thread {
    let thread: Thread;
    if ("threadId" in target) {
      const found = this.threads.find((t) => t.id === target.threadId);
      if (!found) throw new HttpError(404, `no thread ${target.threadId}`);
      thread = found;
    } else {
      thread = { id: this.nextId++, anchor: target.anchor, messages: [] };
      this.threads.push(thread);
    }
    const history = thread.messages.map((m) => ({ author: m.author, text: m.text }));
    thread.messages.push(this.message("user", text));
    this.push({ type: "comment", id: thread.id, anchor: thread.anchor, text, history, ...this.noted(thread) });
    this.save();
    this.changed();
    return thread;
  }

  /** A new open question of a grill: a thread nobody has said anything in yet. */
  ask(question: NewQuestion, by: QuestionState["by"]): Thread {
    const thread = this.addQuestion(question, by);
    this.save();
    this.changed();
    return thread;
  }

  private addQuestion({ title, description }: NewQuestion, by: QuestionState["by"]): Thread {
    const thread: Thread = {
      id: this.nextId++,
      anchor: { kind: "question", title },
      messages: [],
      question: { ...(description ? { description, descriptionHtml: renderMarkdown(description) } : {}), by },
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
    this.queueForAgent({ type: "more", questions: questionsOf(this.threads).map(summarize) });
    this.changed();
  }

  /** The user sets a question aside, or takes it up again: one that was skipped, or one another answer made irrelevant. */
  skip(threadId: number, skipped: boolean): Thread {
    const thread = this.questionThread(threadId);
    if (skipped) thread.question.skipped = true;
    else {
      delete thread.question.skipped;
      delete thread.question.irrelevant;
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
    const thread = this.questionThread(threadId);
    const recommended = recommendationOf(thread.question.description);
    if (!recommended) throw new HttpError(400, `question ${threadId} has no recommendation to agree with`);
    this.decide(thread.question, recommended, thread.id);
    return this.comment(AGREED, { threadId });
  }

  private questionThread(threadId: number): Thread & { question: QuestionState } {
    const thread = this.threads.find((t) => t.id === threadId);
    if (!thread?.question) throw new HttpError(404, `no question ${threadId}`);
    return thread as Thread & { question: QuestionState };
  }

  /**
   * The decision on a question as it is now; an empty one takes it back, and
   * with it what it meant for the others: the questions it (`id`) made
   * irrelevant and the notes it left. Answering a skipped or irrelevant
   * question takes it up again.
   */
  private decide(question: QuestionState, answer: string | null, id: number) {
    const text = answer?.trim();
    if (text) {
      question.answer = text;
      question.answerHtml = renderInline(text);
      delete question.skipped;
      delete question.irrelevant;
    } else {
      delete question.answer;
      delete question.answerHtml;
      for (const { question: other } of this.threads) {
        if (!other) continue;
        if (other.irrelevant?.by === id) delete other.irrelevant;
        if (other.context) other.context = other.context.filter((c) => c.by !== id);
        if (other.context?.length === 0) delete other.context;
      }
    }
  }

  /**
   * The reply to a thread: the agent's (`mex answer`) or the answerer's. The
   * lines of notes it ends with are not part of the answer (see `splitNotes`):
   * they note the changes the thread asks for and, on a grill's question, the
   * user's decision and the questions it opens.
   */
  answer(threadId: number, reply: string): Thread {
    const thread = this.threads.find((t) => t.id === threadId);
    if (!thread) throw new HttpError(404, `no thread ${threadId}`);
    const { text, edits, answer, questions, irrelevant, context } = splitNotes(reply);
    this.drafts.delete(threadId);
    this.unstreamed.delete(threadId);
    thread.messages.push(this.message("agent", text));
    const changes = applyChangeEdits(thread.changes ?? [], edits);
    if (changes.length > 0) thread.changes = changes;
    else delete thread.changes;
    if (thread.question) {
      if (answer !== undefined) this.decide(thread.question, answer, thread.id);
      // A question that is already on the list is not asked twice.
      for (const q of questions) if (!this.threads.some((t) => t.anchor.kind === "question" && t.anchor.title === q.title)) this.addQuestion(q, "agent");
      // The questions this decision makes moot; never the one being decided.
      for (const { id, reason } of irrelevant ?? []) {
        const other = this.threads.find((t) => t.id === id && t !== thread)?.question;
        if (!other) continue;
        if (reason) other.irrelevant = { reason, by: thread.id };
        else delete other.irrelevant;
      }
      // What this decision means for other questions: one note from this question on each, the latest.
      for (const { id, text } of context ?? []) {
        const other = this.threads.find((t) => t.id === id && t !== thread)?.question;
        if (!other) continue;
        const rest = (other.context ?? []).filter((c) => c.by !== thread.id);
        other.context = text ? [...rest, { text, html: renderInline(text), by: thread.id }] : rest;
        if (other.context.length === 0) delete other.context;
      }
    }
    this.save();
    this.changed();
    return thread;
  }

  /**
   * "Finish review", with the reviewer's final note (saved with the threads).
   * The note is the list of changes to make; the agent also gets what the
   * threads ask for, to warn about the changes the reviewer took out of it.
   * A grill is finished with `answers`, the answers the user wrote or edited
   * in the dialog, by question id (an empty one takes the answer back); the
   * agent gets every question with its answer.
   */
  finish(note?: string, answers: Record<string, string> = {}) {
    this.finished = true;
    this.note = note?.trim() || undefined;
    for (const [id, answer] of Object.entries(answers)) {
      const question = this.threads.find((t) => t.id === Number(id))?.question;
      if (question) this.decide(question, answer, Number(id));
    }
    const changes = this.threads.flatMap((t) => (t.changes ?? []).map((c) => ({ thread: t.id, text: c.text })));
    const questions = questionsOf(this.threads).map(summarize);
    // Whoever was asked for more questions is told to finish instead.
    this.more = undefined;
    this.queue = this.queue.filter((e) => e.type !== "more");
    this.push({
      type: "finished",
      ...(this.note ? { note: this.note } : {}),
      ...(changes.length > 0 ? { changes } : {}),
      ...(questions.length > 0 ? { questions } : {}),
    });
    this.save();
    this.changed();
  }

  /**
   * Resolves with the next event, or `timeout` after `timeoutMs` or once
   * `signal` aborts (the `mex wait` that asked is gone, so an event handed to
   * it would be lost).
   */
  wait(timeoutMs: number, signal?: AbortSignal): Promise<AgentEvent> {
    this.touchAgent();
    // The agent is back from looking for more questions.
    if (this.more === "taken") {
      this.more = undefined;
      this.changed();
    }
    const next = this.queue.shift();
    if (next) return Promise.resolve(this.taken(next));
    return new Promise((resolve) => {
      const giveUp = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", giveUp);
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve({ type: "timeout" });
      };
      const timer = setTimeout(giveUp, timeoutMs);
      const waiter = (e: AgentEvent) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", giveUp);
        resolve(this.taken(e));
      };
      signal?.addEventListener("abort", giveUp);
      this.waiters.push(waiter);
    });
  }

  /** Puts back an event `wait` returned but could not deliver; it is handed out first. */
  undeliver(event: AgentEvent) {
    if (event.type === "timeout") return;
    if (event.type === "more") this.more = "asked";
    const waiter = this.waiters.shift();
    if (waiter) waiter(event);
    else this.queue.unshift(event);
  }

  /** An event on its way to a `mex wait`. */
  private taken(event: AgentEvent): AgentEvent {
    if (event.type === "more" && this.more) this.more = "taken";
    return event;
  }

  /** What a thread has noted so far, for the comment event: its changes; for a question its description and answer, and the other questions. */
  private noted(thread: Thread) {
    return {
      ...(thread.changes ? { changes: thread.changes } : {}),
      ...(thread.question
        ? {
            question: {
              description: thread.question.description,
              answer: thread.question.answer,
              ...(thread.question.context ? { context: thread.question.context.map((c) => c.text) } : {}),
            },
            others: questionsOf(this.threads).filter((t) => t !== thread).map(summarize),
          }
        : {}),
    };
  }

  /** Records agent activity; notifies the UI only when `agentWaiting` flips. */
  private touchAgent() {
    const wasConnected = this.agentWaiting();
    this.lastWait = Date.now();
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.changed(), AGENT_CONNECTED_MS + 100);
    this.expiry.unref();
    if (!wasConnected) this.changed();
  }

  private emitDraft(threadId: number) {
    const state = this.drafts.get(threadId);
    const question = this.threads.find((t) => t.id === threadId)?.messages.at(-1);
    if (!state || question?.author !== "user") return; // answered meanwhile
    const text = hideNotes(state.text);
    const written = text.trim() !== "";
    const draft: Draft = {
      thread: threadId,
      question: question.id,
      html: written ? renderMarkdown(text) : "",
      ...(!written && state.activity ? { activity: state.activity } : {}),
    };
    this.draftListeners.forEach((l) => l(draft));
  }

  private push(event: AgentEvent) {
    if (event.type === "comment" && this.answerer) return this.answerer(event);
    this.queueForAgent(event);
  }

  private queueForAgent(event: AgentEvent) {
    const waiter = this.waiters.shift();
    if (waiter) waiter(event);
    else this.queue.push(event);
  }

  private message(author: Message["author"], text: string): Message {
    return { id: this.nextId++, author, text, html: renderMarkdown(text), createdAt: new Date().toISOString() };
  }

  private save() {
    const file: ThreadsFile = { nextId: this.nextId, threads: this.threads, ...(this.note ? { note: this.note } : {}) };
    writeFileSync(path.join(this.roundDir, THREADS_FILE), JSON.stringify(file, null, 2) + "\n");
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}



export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
