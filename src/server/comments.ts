import { renderMarkdown } from "../core/aspect.ts";
import type { AgentEvent, Anchor, Message, Thread, ThreadsState } from "../core/types.ts";

/** How long after its last `mex wait` the agent still counts as connected. */
const AGENT_CONNECTED_MS = 90_000;

/**
 * In-memory comment threads plus the queue of events for the agent.
 * The UI adds user messages, `mex wait` drains the queue, `mex answer` adds
 * agent messages. Nothing is persisted.
 */
export class Comments {
  private threads: Thread[] = [];
  private nextId = 1;
  private queue: AgentEvent[] = [];
  private waiters: Array<(e: AgentEvent) => void> = [];
  private lastWait = 0;
  private expiry: NodeJS.Timeout | null = null;
  private finished = false;
  private listeners: Array<() => void> = [];

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  state(): ThreadsState {
    return { threads: this.threads, agentConnected: this.agentConnected(), finished: this.finished };
  }

  private agentConnected(): boolean {
    return Date.now() - this.lastWait < AGENT_CONNECTED_MS;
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
    this.push({ type: "comment", id: thread.id, anchor: thread.anchor, text, history });
    this.changed();
    return thread;
  }

  /** The agent's reply to a thread (`mex answer`). */
  answer(threadId: number, text: string): Thread {
    const thread = this.threads.find((t) => t.id === threadId);
    if (!thread) throw new HttpError(404, `no thread ${threadId}`);
    thread.messages.push(this.message("agent", text));
    this.changed();
    return thread;
  }

  regenerate(aspect: string, note: string) {
    this.push({ type: "regenerate", aspect, note });
  }

  finish() {
    this.finished = true;
    this.push({ type: "finished" });
    this.changed();
  }

  /** Resolves with the next event, or `timeout` after `timeoutMs`. */
  wait(timeoutMs: number): Promise<AgentEvent> {
    this.touchAgent();
    const next = this.queue.shift();
    if (next) return Promise.resolve(next);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve({ type: "timeout" });
      }, timeoutMs);
      const waiter = (e: AgentEvent) => {
        clearTimeout(timer);
        resolve(e);
      };
      this.waiters.push(waiter);
    });
  }

  /** Records agent activity; notifies the UI only when `agentConnected` flips. */
  private touchAgent() {
    const wasConnected = this.agentConnected();
    this.lastWait = Date.now();
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.changed(), AGENT_CONNECTED_MS + 100);
    this.expiry.unref();
    if (!wasConnected) this.changed();
  }

  private push(event: AgentEvent) {
    const waiter = this.waiters.shift();
    if (waiter) waiter(event);
    else this.queue.push(event);
  }

  private message(author: Message["author"], text: string): Message {
    return { id: this.nextId++, author, text, html: renderMarkdown(text), createdAt: new Date().toISOString() };
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
