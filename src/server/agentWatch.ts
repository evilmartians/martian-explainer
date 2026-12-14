// What the agent that runs the review is doing, as far as the server can
// tell. The agent never reports to the server while it writes the aspects, so
// this is put together from what can be observed: its `mex wait` calls, its
// process (when `mex serve` could find it) and the files it writes.

import { execFileSync } from "node:child_process";
import path from "node:path";
import type { AgentState } from "../core/types.ts";

/** Writing one aspect takes a couple of minutes at most; nothing for this long means the agent has stopped. */
export const AGENT_SILENT_MS = 10 * 60_000;

export interface AgentSigns {
  /** The agent has called `mex wait` recently. */
  waiting: boolean;
  /** When `mex wait` was last called; 0 = never. */
  lastWait: number;
}

export class AgentWatch {
  private pid: number | undefined;
  private lastWork: number;
  private now: () => number;
  private alive: (pid: number) => boolean;
  private silentMs: number;

  constructor(opts: { pid?: number; now?: () => number; alive?: (pid: number) => boolean; silentMs?: number } = {}) {
    this.pid = opts.pid;
    this.now = opts.now ?? Date.now;
    this.alive = opts.alive ?? processAlive;
    this.silentMs = opts.silentMs ?? AGENT_SILENT_MS;
    this.lastWork = this.now();
  }

  /** An agent (re)opened the review: `mex serve` on a server that already runs. */
  register(pid: number | undefined) {
    this.pid = pid;
    this.work();
  }

  /** The agent did something other than waiting: wrote a file of the review, answered a comment. */
  work() {
    this.lastWork = this.now();
  }

  /** The agent's process is known and has exited: a fact, where `silent` is a guess. */
  exited(): boolean {
    return this.pid !== undefined && !this.alive(this.pid);
  }

  state(signs: AgentSigns): AgentState {
    if (signs.waiting) return "waiting";
    if (this.exited()) return "gone";
    // It was in its `mex wait` loop and left it without doing anything since.
    if (signs.lastWait > this.lastWork) return "silent";
    return this.now() - this.lastWork > this.silentMs ? "silent" : "working";
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by somebody else
  }
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh"]);
const RUNTIMES = new Set(["node", "bun", "deno"]);

/**
 * The process of the agent that runs this command: the
 * nearest ancestor that is the agent's binary, or a JS runtime running it.
 * Undefined when there is none (run by hand, or on a platform without `ps`);
 * the agent's state is then told from its activity alone. Windows is such a
 * platform: the `ps` of Git Bash takes other arguments and does not see the
 * processes outside MSYS.
 */
export function findAgentPid(agent: string, from = process.ppid): number | undefined {
  if (process.platform === "win32") return undefined;
  const ps = (pid: number, column: string) => execFileSync("ps", ["-o", `${column}=`, "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    for (let pid = from, depth = 0; pid > 1 && depth < 12; depth++) {
      const name = path.basename(ps(pid, "comm")).replace(/^-/, "");
      if (!SHELLS.has(name)) {
        if (agent === "pi") {
          if (name === "pi") return pid;
          if (RUNTIMES.has(name)) {
            // Match the script, not a short substring in a flag or prompt.
            const script = ps(pid, "command").split(/\s+/, 2)[1] ?? "";
            if (path.basename(script) === "pi" || /(?:^|\/)@(?:earendil-works|mariozechner)\/pi-coding-agent\/dist\/(?:bundle\/)?cli\.js$/.test(script)) return pid;
          }
        } else if (name.includes(agent) || (RUNTIMES.has(name) && ps(pid, "command").includes(agent))) return pid;
      }
      pid = Number(ps(pid, "ppid"));
    }
  } catch {
    // no `ps`, or the chain ended
  }
  return undefined;
}
