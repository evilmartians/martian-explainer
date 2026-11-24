import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ViewedState } from "./types.ts";

/**
 * `viewed.json` in a round directory: the files the reviewer has marked as
 * viewed on the Code page, and the changed lines marked as reviewed hunk by
 * hunk. Kept on disk rather than in the browser because every `mex serve`
 * gets a new port, and with it a new origin.
 */
export const VIEWED_FILE = "viewed.json";

export function readViewed(roundDir: string): ViewedState {
  const file = path.join(roundDir, VIEWED_FILE);
  if (!existsSync(file)) return { files: [], lines: {} };
  return { lines: {}, ...JSON.parse(readFileSync(file, "utf8")) };
}

function write(roundDir: string, state: ViewedState): ViewedState {
  writeFileSync(path.join(roundDir, VIEWED_FILE), JSON.stringify(state, null, 2) + "\n");
  return state;
}

/** Marks `keys` (each a `DiffFile.key`) as viewed or not; returns the new state. */
export function setViewed(roundDir: string, keys: string[], viewed: boolean): ViewedState {
  const state = readViewed(roundDir);
  const files = new Set(state.files);
  for (const key of keys) {
    if (viewed) files.add(key);
    else files.delete(key);
  }
  return write(roundDir, { ...state, files: [...files].sort() });
}

/** Marks changed `lines` (`old:<n>` / `new:<n>`) of the file `fileKey` as reviewed or not; returns the new state. */
export function setReviewedLines(roundDir: string, fileKey: string, lines: string[], reviewed: boolean): ViewedState {
  const state = readViewed(roundDir);
  // An own entry only: a key such as `constructor` is not a file with marks.
  const marked = new Set(Object.hasOwn(state.lines, fileKey) ? state.lines[fileKey] : []);
  for (const line of lines) {
    if (reviewed) marked.add(line);
    else marked.delete(line);
  }
  const all = { ...state.lines, [fileKey]: [...marked].sort() };
  if (marked.size === 0) delete all[fileKey];
  return write(roundDir, { ...state, lines: all });
}
