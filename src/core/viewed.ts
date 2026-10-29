import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ViewedState } from "./types.ts";

/**
 * `viewed.json` in a round directory: the files the reviewer has marked as
 * viewed on the Code page. Kept on disk rather than in the browser because
 * every `mex serve` gets a new port, and with it a new origin.
 */
export const VIEWED_FILE = "viewed.json";

export function readViewed(roundDir: string): ViewedState {
  const file = path.join(roundDir, VIEWED_FILE);
  if (!existsSync(file)) return { files: [] };
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Marks `keys` (see `viewedKey` in the UI) as viewed or not; returns the new state. */
export function setViewed(roundDir: string, keys: string[], viewed: boolean): ViewedState {
  const files = new Set(readViewed(roundDir).files);
  for (const key of keys) {
    if (viewed) files.add(key);
    else files.delete(key);
  }
  const state = { files: [...files].sort() };
  writeFileSync(path.join(roundDir, VIEWED_FILE), JSON.stringify(state, null, 2) + "\n");
  return state;
}
