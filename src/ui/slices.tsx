// The slices of the round (see core/slice.ts), from `slices`: refetched while one is being
// written, when the review changes (their diffs and snippets are of its diff) and when the window
// gets the focus back (their code is the project's as it is now). Shared by the ribbon (an item per
// slice), the slice's two pages and whatever tells where a comment was left.

import { createContext, createMemo, onCleanup, useContext, type JSX } from "solid-js";
import type { DiffFile, DiffRef, SlicePage, SlicesState } from "../core/types.ts";
import { OTHER_ID, OTHER_TITLE, otherDiff, otherOf, sliceDiff } from "../core/slice.ts";
import { createLiveStore, onServerEvent, postJson } from "./events.ts";
import { useReview } from "./review.tsx";
import { endpoint } from "./address.ts";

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
  const store = createLiveStore<SlicesState>(() => endpoint(`slices${review.round() ? `?round=${review.round()}` : ""}`), "slices", "id");
  onCleanup(onServerEvent("reload", () => void store.refetch()));
  // A page may show a conversation, and "Finish review" closes the slices too.
  onCleanup(onServerEvent("threads", () => void store.refetch()));
  // The code on the pages is the project's as it is now: looked at again when the reviewer comes back from the editor.
  const onFocus = () => void store.refetch();
  window.addEventListener("focus", onFocus);
  onCleanup(() => window.removeEventListener("focus", onFocus));
  const pages = () => store.get()?.pages ?? [];
  // A slice's diff is cut again only when what it is cut by has changed (its own `@slice` lines, the round's diff):
  // a slice that is being written refetches the list several times a second and names its part line by line, and
  // the files of another slice's diff on screen must stay the same objects, or they are rendered anew.
  const cut = new Map<string, { by: string; files: DiffFile[] }>();
  const cached = (id: string, by: string, files: () => DiffFile[]) => {
    let entry = cut.get(id);
    if (entry?.by !== by) cut.set(id, (entry = { by, files: files() }));
    return entry.files;
  };
  const refsOf = (p: SlicePage) => p.refs.map((r): DiffRef => ({ path: r.path, from: r.from, to: r.to }));
  const diffs = createMemo(() => {
    const diff = review()?.diff ?? [];
    const of = `${review()?.round.id}\n${diff.map((f) => f.key).join("\n")}`;
    const found = new Map(pages().map((p) => [p.id, cached(p.id, `${of}\n${JSON.stringify(refsOf(p))}`, () => sliceDiff(diff, refsOf(p)))]));
    const others = otherOf(pages())?.map(refsOf);
    const other = others ? cached(OTHER_ID, `${of}\n${JSON.stringify(others)}`, () => otherDiff(diff, others)) : [];
    if (other.length > 0) found.set(OTHER_ID, other);
    for (const id of cut.keys()) if (id !== OTHER_ID && !found.has(id)) cut.delete(id);
    return found;
  });
  // The items too stay the same objects while nothing of them has changed, and so does the list of them:
  // the ribbon renders one link for each, and the Code page of a slice takes its files from its item.
  const items = createMemo<SliceItem[]>((prev) => {
    const keep = (item: SliceItem) => {
      const was = prev.find((i) => i.id === item.id);
      return was && was.title === item.title && was.page === item.page && was.diff === item.diff ? was : item;
    };
    const next = [
      ...pages().map((page) => keep({ id: page.id, title: page.title, page, diff: diffs().get(page.id) ?? [] })),
      ...(diffs().has(OTHER_ID) ? [keep({ id: OTHER_ID, title: OTHER_TITLE, diff: diffs().get(OTHER_ID)! })] : []),
    ];
    return next.length === prev.length && next.every((item, i) => item === prev[i]) ? prev : next;
  }, []);
  const api: SlicesApi = Object.assign(() => store.get(), {
    pages,
    items,
    item: (id: string) => items().find((i) => i.id === id),
    ask: async (question: string) => {
      const { id } = await postJson<{ id: string }>(endpoint("slices"), { question });
      await store.refetch();
      return id;
    },
    retry: async (id: string) => {
      await postJson(endpoint(`slices/${encodeURIComponent(id)}/retry`), {});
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

/** The address of a slice's page, or of its part of the diff. */
export const slicePath = (id: string, code = false) => `/slices/${encodeURIComponent(id)}${code ? "/code" : ""}`;

/** The slice the address is in (`/slices/<id>`, `/slices/<id>/code`), if it is in one. */
export const sliceOf = (pathname: string) => {
  const id = pathname.match(/^\/slices\/([^/]+)/)?.[1];
  return id === undefined ? undefined : decodeURIComponent(id);
};
