// What the reviewer has been through: the `ViewedState` from `/api/viewed`,
// refetched on the server's `viewed` event, with changes shown right away and
// sent to the server in the background. Files are marked as viewed on the
// Code page; changed lines are marked as reviewed hunk by hunk, in the
// snippets of the review and on the Code page, which share the marks. A file
// whose every changed line is reviewed is viewed, the same as one marked so.

import { createContext, createMemo, createSignal, useContext, type JSX } from "solid-js";
import type { DiffFile, DiffLine, ViewedState } from "../core/types.ts";
import { createLiveStore, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

export interface ViewedApi {
  /** Marked as viewed, or every changed line of it is reviewed. */
  isViewed: (file: DiffFile) => boolean;
  /** Marks files as viewed or not. Not viewed also takes the reviewed marks off their lines: the files are to be read again. */
  set: (files: DiffFile[], viewed: boolean) => Promise<void>;
  /** A changed line of `file` (a file of the review, not a snippet of it) is marked as reviewed. */
  isReviewed: (file: DiffFile, line: DiffLine) => boolean;
  setReviewed: (file: DiffFile, lines: DiffLine[], reviewed: boolean) => Promise<void>;
  /** Loaded (or failed to): until then every file would look unviewed and open. */
  loaded: () => boolean;
}

const ViewedContext = createContext<ViewedApi>();

export function ViewedProvider(props: { children: JSX.Element }) {
  const review = useReview();
  const query = () => (review.round() ? `?round=${review.round()}` : "");
  const store = createLiveStore<ViewedState>(() => `/api/viewed${query()}`, "viewed", "id");
  // Keys (of files, and of lines as `<file key> <line key>`) changed locally and not yet confirmed by a refetch.
  const [pending, setPending] = createSignal(new Map<string, boolean>());
  const files = createMemo(() => new Set(store.get()?.files ?? []));
  const lines = createMemo(() => new Map(Object.entries(store.get()?.lines ?? {}).map(([file, marked]) => [file, new Set(marked)])));

  /** Shows `keys` as `value` at once, until `request` is answered and the state refetched. */
  const change = async (keys: string[], value: boolean, request: () => Promise<unknown>) => {
    setPending((m) => new Map([...m, ...keys.map((k) => [k, value] as const)]));
    try {
      await request();
      await store.refetch();
    } finally {
      setPending((m) => new Map([...m].filter(([k]) => !keys.includes(k))));
    }
  };

  const isMarked = (key: string, mark: string) => pending().get(`${key} ${mark}`) ?? !!lines().get(key)?.has(mark);
  const setMarks = (key: string, marks: string[], reviewed: boolean) =>
    change(marks.map((m) => `${key} ${m}`), reviewed, () => postJson(`/api/viewed/lines${query()}`, { file: key, lines: marks, reviewed }));

  const api: ViewedApi = {
    isViewed: (file) => {
      const key = viewedKey(file);
      if (pending().get(key) ?? files().has(key)) return true;
      const marks = changeKeys(file);
      return marks.length > 0 && marks.every((m) => isMarked(key, m));
    },
    set: async (list, viewed) => {
      const keys = list.map(viewedKey);
      const work = [change(keys, viewed, () => postJson(`/api/viewed${query()}`, { keys, viewed }))];
      if (!viewed) {
        for (const file of list) {
          const marks = changeKeys(file).filter((m) => isMarked(viewedKey(file), m));
          if (marks.length > 0) work.push(setMarks(viewedKey(file), marks, false));
        }
      }
      await Promise.all(work);
    },
    isReviewed: (file, line) => line.kind !== "context" && isMarked(viewedKey(file), changeKey(line)),
    setReviewed: (file, list, reviewed) => {
      const marks = list.filter((l) => l.kind !== "context").map(changeKey);
      return marks.length === 0 ? Promise.resolve() : setMarks(viewedKey(file), marks, reviewed);
    },
    loaded: () => store.get() !== undefined || store.error() !== undefined,
  };
  return <ViewedContext.Provider value={api}>{props.children}</ViewedContext.Provider>;
}

export function useViewed(): ViewedApi {
  const ctx = useContext(ViewedContext);
  if (!ctx) throw new Error("useViewed outside ViewedProvider");
  return ctx;
}

/** A changed line within its file: `old:<n>` for a removed line, `new:<n>` for an added one. */
function changeKey(line: DiffLine): string {
  return line.kind === "del" ? `old:${line.oldNumber}` : `new:${line.newNumber}`;
}

const changes = new WeakMap<DiffFile, string[]>();

/** The keys of all the changed lines of a file. */
function changeKeys(file: DiffFile): string[] {
  let list = changes.get(file);
  if (!list) changes.set(file, (list = file.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context").map(changeKey))));
  return list;
}

const keys = new WeakMap<DiffFile, string>();

/** `<path>@<hash of the hunks>`: a file stays viewed, and its lines reviewed, only while its diff is the same. */
export function viewedKey(file: DiffFile): string {
  let key = keys.get(file);
  if (!key) {
    // FNV-1a over the hunks; collisions only cost a wrongly kept checkmark.
    let h = 0x811c9dc5;
    const add = (s: string) => {
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    };
    for (const hunk of file.hunks) {
      add(`@${hunk.oldStart},${hunk.newStart}`);
      for (const line of hunk.lines) add(line.kind[0] + line.text + "\n");
    }
    keys.set(file, (key = `${file.path}@${(h >>> 0).toString(16)}`));
  }
  return key;
}
