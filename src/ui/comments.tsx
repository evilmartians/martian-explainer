// Comment threads: the `ThreadsState` from `/api/threads`, refetched on the
// server's `threads` event, plus the actions that change it.

import { createContext, useContext, type JSX } from "solid-js";
import type { Anchor, LineAnchor, Thread, ThreadsState } from "../core/types.ts";
import { sameAnchor } from "../core/anchor.ts";
import { createLiveStore, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

export interface CommentsApi {
  state: () => ThreadsState | undefined;
  /** A past round, or the review was finished: show threads without composers. */
  readOnly: () => boolean;
  threadsFor: (anchor: Anchor) => Thread[];
  threadsForAspect: (aspect: string) => Thread[];
  /** Line threads of a file, keyed by `${side}:${line}` of their last line. */
  lineThreads: (file: string) => Map<string, Thread[]>;
  /** Threads on a file as a whole. */
  fileThreads: (file: string) => Thread[];
  start: (anchor: Anchor, text: string) => Promise<void>;
  reply: (threadId: number, text: string) => Promise<void>;
  /** "Finish review" with the final review note. */
  finish: (note: string) => Promise<void>;
}

const CommentsContext = createContext<CommentsApi>();

export function CommentsProvider(props: { children: JSX.Element }) {
  const review = useReview();
  const { get: state, refetch } = createLiveStore<ThreadsState>(() => `/api/threads${review.round() ? `?round=${review.round()}` : ""}`, "threads", "id");

  const threads = () => state()?.threads ?? [];
  const api: CommentsApi = {
    state,
    readOnly: () => state()?.readOnly ?? !review.isLatest(),
    threadsFor: (anchor) => threads().filter((t) => sameAnchor(t.anchor, anchor)),
    threadsForAspect: (aspect) => threads().filter((t) => t.anchor.kind === "text" && t.anchor.aspect === aspect),
    lineThreads: (file) => {
      const map = new Map<string, Thread[]>();
      for (const t of threads()) {
        if (t.anchor.kind !== "line" || t.anchor.file !== file) continue;
        const key = lineKey(t.anchor);
        map.set(key, [...(map.get(key) ?? []), t]);
      }
      return map;
    },
    fileThreads: (file) => threads().filter((t) => t.anchor.kind === "file" && t.anchor.file === file),
    start: async (anchor, text) => {
      await postJson("/api/threads", { anchor, text });
      await refetch();
    },
    reply: async (threadId, text) => {
      await postJson(`/api/threads/${threadId}/messages`, { text });
      await refetch();
    },
    finish: async (note) => {
      await postJson("/api/finish", { note });
      await refetch();
    },
  };
  return <CommentsContext.Provider value={api}>{props.children}</CommentsContext.Provider>;
}

export function useComments(): CommentsApi {
  const ctx = useContext(CommentsContext);
  if (!ctx) throw new Error("useComments outside CommentsProvider");
  return ctx;
}

export function lineKey(a: Pick<LineAnchor, "side" | "line">): string {
  return `${a.side}:${a.line}`;
}
