// Files marked as viewed on the Code page: the `ViewedState` from
// `/api/viewed`, refetched on the server's `viewed` event, with changes shown
// right away and sent to the server in the background.

import { createSignal } from "solid-js";
import type { DiffFile, ViewedState } from "../core/types.ts";
import { createLiveStore, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

export function useViewed() {
  const review = useReview();
  const query = () => (review.round() ? `?round=${review.round()}` : "");
  const store = createLiveStore<ViewedState>(() => `/api/viewed${query()}`, "viewed", "id");
  // Keys changed locally and not yet confirmed by a refetch.
  const [pending, setPending] = createSignal(new Map<string, boolean>());
  const saved = () => new Set(store.get()?.files ?? []);

  const isViewed = (file: DiffFile) => {
    const key = viewedKey(file);
    return pending().get(key) ?? saved().has(key);
  };
  const set = async (files: DiffFile[], viewed: boolean) => {
    const keys = files.map(viewedKey);
    setPending((m) => new Map([...m, ...keys.map((k) => [k, viewed] as const)]));
    try {
      await postJson(`/api/viewed${query()}`, { keys, viewed });
      await store.refetch();
    } finally {
      setPending((m) => new Map([...m].filter(([k]) => !keys.includes(k))));
    }
  };
  /** Loaded (or failed to): until then every file would look unviewed and open. */
  const loaded = () => store.get() !== undefined || store.error() !== undefined;
  return { isViewed, set, loaded };
}

const keys = new WeakMap<DiffFile, string>();

/** `<path>@<hash of the hunks>`: a file stays viewed only while its diff is the same. */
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
