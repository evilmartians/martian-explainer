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
    // It was in its `mex wait` and left it without doing anything since.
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

/** The entry points of the agents whose names are too short to look for in a command line: "prompt" has an "omp" in it. */
const SCRIPTS: Record<string, RegExp> = {
  pi: /(?:^|\/)@(?:earendil-works|mariozechner)\/pi-coding-agent\/dist\/(?:bundle\/)?cli\.js$/,
  omp: /(?:^|\/)@oh-my-pi\/pi-coding-agent\/dist\/cli\.js$/,
};

/** Whether a process is the agent: its binary, or a JS runtime running it. `command` gives its whole command line. */
function isAgent(agent: string, name: string, command: () => string): boolean {
  const entry = SCRIPTS[agent];
  if (!entry) return name.includes(agent) || (RUNTIMES.has(name) && command().includes(agent));
  if (name === agent) return true;
  if (!RUNTIMES.has(name)) return false;
  // Match the script, not a short substring in a flag or prompt.
  const script = command().split(/\s+/, 2)[1] ?? "";
  return path.basename(script) === agent || entry.test(script);
}

/**
 * The nearest ancestor of this command that is one of `agents`. Undefined when
 * there is none (run by hand, or on a platform without `ps`). Windows is such a
 * platform: the `ps` of Git Bash takes other arguments and does not see the
 * processes outside MSYS.
 */
export function nearestAgent(agents: readonly string[], from = process.ppid): { agent: string; pid: number; command: string } | undefined {
  if (process.platform === "win32") return undefined;
  const ps = (pid: number, column: string) => execFileSync("ps", ["-o", `${column}=`, "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    for (let pid = from, depth = 0; pid > 1 && depth < 12; depth++) {
      const name = path.basename(ps(pid, "comm")).replace(/^-/, "");
      if (!SHELLS.has(name)) {
        const agent = agents.find((a) => isAgent(a, name, () => ps(pid, "command")));
        if (agent) return { agent, pid, command: ps(pid, "command") };
      }
      pid = Number(ps(pid, "ppid"));
    }
  } catch {
    // no `ps`, or the chain ended
  }
  return undefined;
}

/**
 * The process of the agent that runs this command. Without one the agent's
 * state is told from its activity alone.
 */
export function findAgentPid(agent: string, from = process.ppid): number | undefined {
  return nearestAgent([agent], from)?.pid;
}

/**
 * The session of Codex that runs this command, when it stays after its turn
 * ends and so can be woken by a message (see wake.ts). `codex exec` ends with
 * its turn. The variable alone does not tell: an agent started from Codex
 * inherits it. `agents`: all that may run it.
 */
export function codexSession(agents: readonly string[], env: NodeJS.ProcessEnv = process.env, nearest = nearestAgent): string | undefined {
  if (!env.CODEX_THREAD_ID) return undefined;
  const found = nearest(agents);
  if (found?.agent !== "codex" || /\s(exec|e|review)(\s|$)/.test(found.command)) return undefined;
  return env.CODEX_THREAD_ID;
}

/**
 * The agents that share one skill, which therefore cannot name its agent, and
 * how each shows itself to the commands it runs. OpenCode 1 sets `OPENCODE`
 * for itself and all it starts, its next version `OPENCODE_TERMINAL` for the
 * commands only. Oh My Pi is a fork of Pi with a mark of its own.
 */
const MARKS: Record<string, (env: NodeJS.ProcessEnv) => boolean> = {
  pi: (env) => Boolean(env.PI_CODING_AGENT) || env.AI_AGENT === "pi",
  opencode: (env) => Boolean(env.OPENCODE || env.OPENCODE_TERMINAL),
  omp: (env) => Boolean(env.OMPCODE),
};

/** The agents `detectAgent` can tell. */
export const DETECTED_AGENTS: readonly string[] = Object.keys(MARKS);

/**
 * Which of `DETECTED_AGENTS` runs this command; undefined when it cannot be
 * told. The variables are inherited, so an agent started from another one
 * carries the marks of both: then, as without any mark, the nearest process
 * decides.
 */
export function detectAgent(env: NodeJS.ProcessEnv = process.env, nearest = (agents: readonly string[]) => nearestAgent(agents)?.agent): string | undefined {
  const marked = DETECTED_AGENTS.filter((agent) => MARKS[agent](env));
  return marked.length === 1 ? marked[0] : nearest(DETECTED_AGENTS);
}
