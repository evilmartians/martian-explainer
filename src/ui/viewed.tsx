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
  /** A changed line of `file` is marked as reviewed. */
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
  // Changes made here and not yet confirmed by a refetch, by key (of a file, or `<file key> <line key>` of a
  // line). Each holds the change that set it, so an earlier change finishing does not take a later one's away.
  const [pending, setPending] = createSignal(new Map<string, { value: boolean }>());
  const files = createMemo(() => new Set(store.get()?.files ?? []));
  const lines = createMemo(() => new Map(Object.entries(store.get()?.lines ?? {}).map(([file, marked]) => [file, new Set(marked)])));

  /** Shows `keys` as `value` at once, until `request` is answered and the state refetched. */
  const change = async (keys: string[], value: boolean, request: () => Promise<unknown>) => {
    const mine = { value };
    setPending((m) => new Map([...m, ...keys.map((k) => [k, mine] as const)]));
    try {
      await request();
      await store.refetch();
    } finally {
      setPending((m) => new Map([...m].filter(([, change]) => change !== mine)));
    }
  };

  const isMarked = (key: string, mark: string) => pending().get(`${key} ${mark}`)?.value ?? !!lines().get(key)?.has(mark);
  const setMarks = (key: string, marks: string[], reviewed: boolean) =>
    change(marks.map((m) => `${key} ${m}`), reviewed, () => postJson(`/api/viewed/lines${query()}`, { file: key, lines: marks, reviewed }));

  const api: ViewedApi = {
    isViewed: (file) => {
      if (pending().get(file.key)?.value ?? files().has(file.key)) return true;
      let changed = false;
      for (const hunk of file.hunks) {
        for (const line of hunk.lines) {
          if (line.kind === "context") continue;
          if (!isMarked(file.key, changeKey(line))) return false;
          changed = true;
        }
      }
      return changed;
    },
    set: async (list, viewed) => {
      const keys = list.map((f) => f.key);
      const work = [change(keys, viewed, () => postJson(`/api/viewed${query()}`, { keys, viewed }))];
      if (!viewed) {
        for (const file of list) {
          const marks = changeKeys(file).filter((m) => isMarked(file.key, m));
          if (marks.length > 0) work.push(setMarks(file.key, marks, false));
        }
      }
      await Promise.all(work);
    },
    isReviewed: (file, line) => line.kind !== "context" && isMarked(file.key, changeKey(line)),
    setReviewed: (file, list, reviewed) => {
      const marks = list.filter((l) => l.kind !== "context").map(changeKey);
      return marks.length === 0 ? Promise.resolve() : setMarks(file.key, marks, reviewed);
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

// Nothing about a file is remembered here by its object: the review store reuses the objects for other files when
// the round changes, so the key comes with the data (`DiffFile.key`) and the changed lines are read each time.

/** The keys of all the changed lines of a file. */
function changeKeys(file: DiffFile): string[] {
  return file.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "context").map(changeKey));
}
