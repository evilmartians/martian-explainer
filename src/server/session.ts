import { spawn } from "node:child_process";
import { openSync } from "node:fs";
import path from "node:path";

/**
 * A headless agent session the server talks to: one message in, the reply
 * out, shown as it is written. `claudeSession.ts` and `codexSession.ts` open
 * one on the respective CLI.
 */
export interface AgentSession {
  /**
   * Sends a message and resolves with the whole reply. `onText` gets the
   * reply written so far, and an empty string when the agent starts over
   * (what it wrote before looking something up was not the answer).
   * `onActivity` gets what the agent does before it writes, in a few plain
   * words (`Reading src/a.ts`). Rejects when the turn fails or the session is
   * gone; the session is of no use then. One `ask` at a time.
   */
  ask(text: string, onText?: (soFar: string) => void, onActivity?: (activity: string) => void): Promise<string>;
  stop(): void;
}

export interface SessionOptions {
  /** The project the agent reads. */
  cwd: string;
  /** What the agent is there for: its system prompt. */
  instructions: string;
  /** Absent: the CLI's default model. */
  model?: string;
  /** A file the CLI's stderr is appended to. */
  log: string;
}

export type OpenSession = (opts: SessionOptions) => AgentSession;

/** A turn that writes nothing for this long has hung. */
export const SILENCE_TIMEOUT_MS = 5 * 60_000;

/** One message to a session. Fails when it has neither written nor done anything for `timeoutMs`: a reply that is still coming is never cut off. */
export function askOrHang(agent: AgentSession, text: string, timeoutMs: number, onText: (soFar: string) => void = () => {}, onActivity: (activity: string) => void = () => {}): Promise<string> {
  let timer: NodeJS.Timeout;
  let hung: (err: Error) => void;
  const silence = new Promise<never>((_, reject) => (hung = reject));
  const listen = () => {
    clearTimeout(timer);
    timer = setTimeout(() => hung(new Error("the session went silent")), timeoutMs);
  };
  listen();
  const reply = agent.ask(
    text,
    (soFar) => {
      listen();
      onText(soFar);
    },
    (activity) => {
      listen();
      onActivity(activity);
    },
  );
  return Promise.race([reply, silence]).finally(() => clearTimeout(timer));
}

/**
 * A child process that reads and writes one JSON value per line. `onGone` is
 * called once, when it could not be started or has exited.
 */
export function jsonLines(command: string, args: string[], opts: { cwd: string; log: string }, onMessage: (message: unknown) => void, onGone: (err: Error) => void) {
  const child = spawn(command, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", openSync(opts.log, "a")] });
  // Both are pipes, as asked for above.
  const stdin = child.stdin!;
  const stdout = child.stdout!;
  let gone = false;
  const leave = (err: Error) => {
    if (gone) return;
    gone = true;
    onGone(err);
  };
  child.on("error", (err) => leave(new Error(`could not start ${command}: ${err.message}`)));
  child.on("exit", (code, signal) => leave(new Error(`${command} exited (${signal ?? `code ${code}`})`)));
  // Writing to a child that has just exited: the `exit` handler reports it.
  stdin.on("error", () => {});
  let buffer = "";
  stdout.setEncoding("utf8");
  stdout.on("data", (chunk: string) => {
    buffer += chunk;
    for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        continue; // not ours: a stray line of output
      }
      onMessage(message);
    }
  });
  return {
    send: (message: unknown) => void stdin.write(JSON.stringify(message) + "\n"),
    kill: () => {
      gone = true;
      child.kill();
    },
  };
}

/** `file` as the reviewer knows it: relative to the project when it is inside. */
export function projectPath(cwd: string, file: string): string {
  const relative = path.relative(cwd, path.resolve(cwd, file));
  return relative && !relative.startsWith("..") ? relative : file;
}
