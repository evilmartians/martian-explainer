import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Thread } from "./types.ts";
import { anchorQuote, describeAnchor } from "./anchor.ts";

export { describeAnchor };

/** `threads.json` in a round directory: the comment threads of that round. */
export const THREADS_FILE = "threads.json";

export interface ThreadsFile {
  nextId: number;
  threads: Thread[];
  /** The reviewer's final note, left when finishing the review. */
  note?: string;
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

/** The threads of a round, and its final note, as markdown for the agent: `previous.md` and `mex threads`. */
export function formatThreads(round: string, threads: Thread[], note?: string): string {
  const final = note ? `### Final review note\n\n${note}\n` : "";
  if (threads.length === 0) return final ? `${final}\nNo comments were left on the code or the text.\n` : "No comments were left.\n";
  const list = threads
    .map((t) => {
      const head = `### Thread ${round}/${t.id} · ${describeAnchor(t.anchor)}`;
      const quoted = anchorQuote(t.anchor);
      const quote = quoted ? `\n> ${quoted.replace(/\n/g, "\n> ")}\n` : "";
      const messages = t.messages.map((m) => `**${m.author === "user" ? "reviewer" : "agent"}:** ${m.text}`).join("\n\n");
      const open = t.messages.at(-1)?.author === "user" ? "\n\n_(not answered)_" : "";
      return `${head}\n${quote}\n${messages}${open}\n`;
    })
    .join("\n");
  return final ? `${final}\n${list}` : list;
}
