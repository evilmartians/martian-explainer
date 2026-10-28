import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Anchor, Thread } from "./types.ts";

/** `threads.json` in a round directory: the comment threads of that round. */
export const THREADS_FILE = "threads.json";

export interface ThreadsFile {
  nextId: number;
  threads: Thread[];
}

export function readThreadsFile(roundDir: string): ThreadsFile {
  const file = path.join(roundDir, THREADS_FILE);
  if (!existsSync(file)) return { nextId: 1, threads: [] };
  return JSON.parse(readFileSync(file, "utf8"));
}

/** `01/3` or `1/3` -> round `01`, thread 3. */
export function parseThreadRef(text: string): { round: string; id: number } | null {
  const m = text.trim().match(/^(\d+)\/(\d+)$/);
  return m ? { round: m[1].padStart(2, "0"), id: Number(m[2]) } : null;
}

/** The threads of a round as markdown, for the agent: `previous.md` and `mex threads`. */
export function formatThreads(round: string, threads: Thread[]): string {
  if (threads.length === 0) return "No comments were left.\n";
  return threads
    .map((t) => {
      const head = `### Thread ${round}/${t.id} · ${describeAnchor(t.anchor)}`;
      const quote = t.anchor.kind === "text" ? `\n> ${t.anchor.quote.replace(/\n/g, "\n> ")}\n` : "";
      const messages = t.messages.map((m) => `**${m.author === "user" ? "reviewer" : "agent"}:** ${m.text}`).join("\n\n");
      const open = t.messages.at(-1)?.author === "user" ? "\n\n_(not answered)_" : "";
      return `${head}\n${quote}\n${messages}${open}\n`;
    })
    .join("\n");
}

export function describeAnchor(anchor: Anchor): string {
  if (anchor.kind === "line") return `${anchor.file}:${anchor.line}${anchor.side === "old" ? " (deleted line)" : ""}`;
  return `text of aspect ${anchor.aspect}`;
}
