// Comment threads: the `ThreadsState` from `/api/threads`, refetched on the
// server's `threads` event, plus the actions that change it.

import { createContext, useContext, type JSX } from "solid-js";
import type { Anchor, LineAnchor, Thread, ThreadsState } from "../core/types.ts";
import { createLiveStore, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

export interface CommentsApi {
  state: () => ThreadsState | undefined;
  /** A past round, or the review was finished: show threads without composers. */
  readOnly: () => boolean;
  threadsFor: (anchor: Anchor) => Thread[];
  threadsForAspect: (aspect: string) => Thread[];
  /** Line threads of a file, keyed by `${side}:${line}`. */
  lineThreads: (file: string) => Map<string, Thread[]>;
  start: (anchor: Anchor, text: string) => Promise<void>;
  reply: (threadId: number, text: string) => Promise<void>;
  finish: () => Promise<void>;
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
    start: async (anchor, text) => {
      await postJson("/api/threads", { anchor, text });
      await refetch();
    },
    reply: async (threadId, text) => {
      await postJson(`/api/threads/${threadId}/messages`, { text });
      await refetch();
    },
    finish: async () => {
      await postJson("/api/finish", {});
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

function sameAnchor(a: Anchor, b: Anchor): boolean {
  if (a.kind === "line" && b.kind === "line") return a.file === b.file && a.side === b.side && a.line === b.line;
  if (a.kind === "text" && b.kind === "text") return a.aspect === b.aspect && a.quote === b.quote;
  return false;
}
