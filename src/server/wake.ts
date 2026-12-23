import { execFile } from "node:child_process";
import type { Wake } from "../hosts/local/store/reviewState.ts";

// The Codex session that runs a review ends its turn and is woken by a message
// when there is something for it, so waiting costs it no turns. Codex itself
// does not wake a session when a command in the background ends.

/** What `mex wait` says of a session that can be woken. */
export interface WakeRequest {
  thread: string;
  /** Its `CODEX_HOME`: where its messages are looked for. */
  home?: string;
}

const run = (args: string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile("codex", args, { timeout: 15_000 }, (err, out, stderr) => (err ? reject(new Error(stderr.trim().split("\n")[0] || err.message)) : resolve(out))).stdin?.end();
  });

/** Whether this server can send messages to the session: Codex has `queue` since 0.149. */
export async function canWake({ thread, home }: WakeRequest): Promise<boolean> {
  // The id comes with a request and ends up in a command.
  if (typeof thread !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(thread)) return false;
  if ((home || undefined) !== (process.env.CODEX_HOME || undefined)) return false;
  // A Codex that does not know the command prints its general help, and does not fail.
  return run(["queue", "--help"]).then(
    (help) => help.includes("--thread"),
    () => false,
  );
}

/**
 * Puts a message into the session as if the user had written it. An idle
 * session takes it within some ten seconds, a busy one after its turn, a closed
 * one when it is opened again, and one whose last turn the user interrupted
 * after the user's next message. That it was taken is not told.
 */
export async function wakeUp(wake: Wake, message: string): Promise<void> {
  await run(["queue", "--thread", wake.thread, "--message", message]);
}
