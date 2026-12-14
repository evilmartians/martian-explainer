// The slices of the round (see core/slice.ts), from `/api/slices`: refetched while one is being
// written, when the review changes (their diffs and snippets are of its diff) and when the window
// gets the focus back (their code is the project's as it is now). Shared by the ribbon (an item per
// slice), the slice's two pages and whatever tells where a comment was left.

import { createContext, createMemo, onCleanup, untrack, useContext, type JSX } from "solid-js";
import type { DiffFile, DiffRef, SlicePage, SlicesState } from "../core/types.ts";
import { OTHER_ID, otherDiff, sliceDiff } from "../core/slice.ts";
import { createLiveStore, onServerEvent, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

/** What the slice "Other" is called. */
export const OTHER_TITLE = "Other";

/** An item of the ribbon: a slice, or "Other" (what the slices the agent named leave out), which has no page of its own. */
export interface SliceItem {
  id: string;
  title: string;
  /** Absent for "Other". */
  page?: SlicePage;
  /** The slice's part of the round's diff; empty for a slice that is its text alone. */
  diff: DiffFile[];
}

export interface SlicesApi {
  (): SlicesState | undefined;
  pages: () => SlicePage[];
  /** The slices as the ribbon lists them, "Other" last. */
  items: () => SliceItem[];
  item: (id: string) => SliceItem | undefined;
  /** Asks for a slice; resolves with its id once it is listed. */
  ask: (question: string) => Promise<string>;
  /** Asks again for a slice that could not be written. */
  retry: (id: string) => Promise<void>;
}

const SlicesContext = createContext<SlicesApi>();

export function SlicesProvider(props: { children: JSX.Element }) {
  const review = useReview();
  const store = createLiveStore<SlicesState>(() => `/api/slices${review.round() ? `?round=${review.round()}` : ""}`, "slices", "id");
  onCleanup(onServerEvent("reload", () => void store.refetch()));
  // A page may show a conversation, and "Finish review" closes the slices too.
  onCleanup(onServerEvent("threads", () => void store.refetch()));
  // The code on the pages is the project's as it is now: looked at again when the reviewer comes back from the editor.
  const onFocus = () => void store.refetch();
  window.addEventListener("focus", onFocus);
  onCleanup(() => window.removeEventListener("focus", onFocus));
  const pages = () => store.get()?.pages ?? [];
  // The diffs are cut again only when what they are cut by has changed: a slice that is being written
  // refetches the list several times a second, and the files of a diff on screen must stay the same objects.
  const cuts = createMemo(() => JSON.stringify([store.get()?.otherReady, pages().map((p) => [p.id, p.proposed && p.status === "done", p.refs.map((r) => [r.path, r.from, r.to])])]));
  const diffs = createMemo(() => {
    cuts();
    const diff = review()?.diff ?? [];
    // Read without tracking the pages themselves: `cuts` says when they matter.
    const list = untrack(() => pages().map((p) => ({ id: p.id, named: p.proposed && p.status === "done", refs: p.refs.map((r): DiffRef => ({ ...r })) })));
    const otherReady = untrack(() => store.get()?.otherReady);
    const found = new Map(list.map((p) => [p.id, sliceDiff(diff, p.refs)]));
    const other = otherReady ? otherDiff(diff, list.filter((p) => p.named).map((p) => p.refs)) : [];
    if (other.length > 0) found.set(OTHER_ID, other);
    return found;
  });
  const items = createMemo((): SliceItem[] => [
    ...pages().map((page) => ({ id: page.id, title: page.title, page, diff: diffs().get(page.id) ?? [] })),
    ...(diffs().has(OTHER_ID) ? [{ id: OTHER_ID, title: OTHER_TITLE, diff: diffs().get(OTHER_ID)! }] : []),
  ]);
  const api: SlicesApi = Object.assign(() => store.get(), {
    pages,
    items,
    item: (id: string) => items().find((i) => i.id === id),
    ask: async (question: string) => {
      const { id } = await postJson<{ id: string }>("/api/slices", { question });
      await store.refetch();
      return id;
    },
    retry: async (id: string) => {
      await postJson(`/api/slices/${encodeURIComponent(id)}/retry`, {});
      await store.refetch();
    },
  });
  return <SlicesContext.Provider value={api}>{props.children}</SlicesContext.Provider>;
}

export function useSlices(): SlicesApi {
  const ctx = useContext(SlicesContext);
  if (!ctx) throw new Error("useSlices outside SlicesProvider");
  return ctx;
}

/** The slice the address is in (`/slices/<id>`, `/slices/<id>/code`), if it is in one. */
export const sliceOf = (pathname: string) => {
  const id = pathname.match(/^\/slices\/([^/]+)/)?.[1];
  return id === undefined ? undefined : decodeURIComponent(id);
};
