import type { ViewedState } from "./types.ts";

// What the reviewer has marked as viewed on the Code page: whole files, and the changed lines hunk by hunk.

/** Marks `keys` (each a `DiffFile.key`) as viewed or not; returns the new state. */
export function markFiles(state: ViewedState, keys: string[], viewed: boolean): ViewedState {
  const files = new Set(state.files);
  for (const key of keys) {
    if (viewed) files.add(key);
    else files.delete(key);
  }
  return { ...state, files: [...files].sort() };
}

/** Marks changed `lines` (`old:<n>` / `new:<n>`) of the file `fileKey` as viewed or not; returns the new state. */
export function markLines(state: ViewedState, fileKey: string, lines: string[], viewed: boolean): ViewedState {
  // An own entry only: a key such as `constructor` is not a file with marks.
  const marked = new Set(Object.hasOwn(state.lines, fileKey) ? state.lines[fileKey] : []);
  for (const line of lines) {
    if (viewed) marked.add(line);
    else marked.delete(line);
  }
  const all = { ...state.lines, [fileKey]: [...marked].sort() };
  if (marked.size === 0) delete all[fileKey];
  return { ...state, lines: all };
}
