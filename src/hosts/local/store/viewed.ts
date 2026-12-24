import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ViewedState } from "../../../core/types.ts";
import { markFiles, markLines } from "../../../core/viewed.ts";
import { saveJson } from "./save.ts";

/**
 * `viewed.json` in a round directory: the files the reviewer has marked as
 * viewed on the Code page, and the changed lines marked as viewed hunk by
 * hunk. Kept on disk rather than in the browser, so that they are there in
 * another browser too, and after the port has changed.
 */
export const VIEWED_FILE = "viewed.json";

export function readViewed(roundDir: string): ViewedState {
  const file = path.join(roundDir, VIEWED_FILE);
  if (!existsSync(file)) return { files: [], lines: {} };
  return { lines: {}, ...JSON.parse(readFileSync(file, "utf8")) };
}

function write(roundDir: string, state: ViewedState): ViewedState {
  saveJson(path.join(roundDir, VIEWED_FILE), state);
  return state;
}

/** See `markFiles`. */
export function setViewed(roundDir: string, keys: string[], viewed: boolean): ViewedState {
  return write(roundDir, markFiles(readViewed(roundDir), keys, viewed));
}

/** See `markLines`. */
export function setViewedLines(roundDir: string, fileKey: string, lines: string[], viewed: boolean): ViewedState {
  return write(roundDir, markLines(readViewed(roundDir), fileKey, lines, viewed));
}
