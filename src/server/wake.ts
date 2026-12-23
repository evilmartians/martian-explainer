import { execFile } from "node:child_process";

/**
 * The Codex session that runs a review and has ended its turn: it is woken by
 * a message when there is something for it, so waiting costs it no turns.
 * Codex itself does not wake a session when a command in the background ends.
 */
export interface Wake {
  /** The id of the session (`CODEX_THREAD_ID`). */
  thread: string;
  /** When it went to wait, in ms. */
  at: number;
}

/** What `mex wait` says of a session that can be woken. */
export interface WakeRequest {
  thread: string;
  /** Its `CODEX_HOME`: where its messages are looked for. */
  home?: string;
}

const run = (args: string[]) =>
  new Promise<void>((resolve, reject) => {
    execFile("codex", args, { timeout: 15_000 }, (err, _out, stderr) => (err ? reject(new Error(stderr.trim().split("\n")[0] || err.message)) : resolve())).stdin?.end();
  });

/** Whether this server can send messages to the session: Codex has `queue` since 0.149. */
export async function canWake({ thread, home }: WakeRequest): Promise<boolean> {
  // The id comes with a request and ends up in a command.
  if (typeof thread !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(thread)) return false;
  if ((home || undefined) !== (process.env.CODEX_HOME || undefined)) return false;
  return run(["queue", "--help"]).then(
    () => true,
    () => false,
  );
}

/**
 * Puts a message into the session as if the user had written it. An idle
 * session takes it within some ten seconds, a busy one after its turn, a closed
 * one when it is opened again, and one whose last turn the user interrupted
 * after the user's next message. That it was taken is not told.
 */
export const wakeUp = (wake: Wake, message: string): Promise<void> => run(["queue", "--thread", wake.thread, "--message", message]);
