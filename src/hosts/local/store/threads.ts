import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderMarkdown } from "../../../core/aspect.ts";
import type { Thread } from "../../../core/types.ts";
import { mediaUrl } from "../../../core/urls.ts";
import { saveJson } from "./save.ts";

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
  const saved = JSON.parse(readFileSync(file, "utf8")) as ThreadsFile;
  // Rendered anew: the HTML in the file is from the version that saved it, which may have let more through.
  for (const t of saved.threads) for (const m of t.messages) m.html = renderMarkdown(m.text, roundMediaUrl(roundDir));
  return saved;
}

export const saveThreadsFile = (roundDir: string, threads: ThreadsFile) => saveJson(path.join(roundDir, THREADS_FILE), threads);

/** Where the server has the media of the round in this directory, `<review>/<round>`. */
export function roundMediaUrl(roundDir: string): string {
  const [review, round] = path.resolve(roundDir).split(path.sep).slice(-2);
  return mediaUrl(review, round);
}
