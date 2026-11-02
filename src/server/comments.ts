import { writeFileSync } from "node:fs";
import path from "node:path";
import { renderMarkdown } from "../core/aspect.ts";
import { readThreadsFile, THREADS_FILE, type ThreadsFile } from "../core/threads.ts";
import type { AgentEvent, Anchor, Message, Thread, ThreadsState } from "../core/types.ts";

/** How long after its last `mex wait` the agent still counts as connected. */
const AGENT_CONNECTED_MS = 90_000;

/**
 * The comment threads of one round plus the queue of events for the agent.
 * The UI adds user messages, `mex wait` drains the queue, `mex answer` adds
 * agent messages. Threads are saved to the round's `threads.json` on every
 * change and loaded from it on start; questions left without an answer are
 * queued for the agent again.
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
  private roundDir: string;

  constructor(roundDir: string) {
    this.roundDir = roundDir;
    ({ threads: this.threads, nextId: this.nextId, note: this.note } = readThreadsFile(roundDir));
    for (const t of this.threads) {
      const last = t.messages.at(-1);
      if (last?.author !== "user") continue;
      const history = t.messages.slice(0, -1).map((m) => ({ author: m.author, text: m.text }));
      this.queue.push({ type: "comment", id: t.id, anchor: t.anchor, text: last.text, history });
    }
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  state(): ThreadsState {
    return { threads: this.threads, agentConnected: this.agentConnected(), finished: this.finished, note: this.note, readOnly: false };
  }

  agentConnected(): boolean {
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
    this.save();
    this.changed();
    return thread;
  }

  /** The agent's reply to a thread (`mex answer`). */
  answer(threadId: number, text: string): Thread {
    const thread = this.threads.find((t) => t.id === threadId);
    if (!thread) throw new HttpError(404, `no thread ${threadId}`);
    thread.messages.push(this.message("agent", text));
    this.save();
    this.changed();
    return thread;
  }

  /** "Finish review", with the reviewer's final note (saved with the threads). */
  finish(note?: string) {
    this.finished = true;
    this.note = note?.trim() || undefined;
    this.push(this.note ? { type: "finished", note: this.note } : { type: "finished" });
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
    const next = this.queue.shift();
    if (next) return Promise.resolve(next);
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
        resolve(e);
      };
      signal?.addEventListener("abort", giveUp);
      this.waiters.push(waiter);
    });
  }

  /** Puts back an event `wait` returned but could not deliver; it is handed out first. */
  undeliver(event: AgentEvent) {
    if (event.type === "timeout") return;
    const waiter = this.waiters.shift();
    if (waiter) waiter(event);
    else this.queue.unshift(event);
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
