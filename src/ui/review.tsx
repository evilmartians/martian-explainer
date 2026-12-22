// Client-side source of truth: the Review object of the selected round from
// `review`, refetched whenever the server reports that the review
// directory changed. The round is the `?round=` search parameter; without it
// the latest (live) round is shown.

import { createContext, useContext, type JSX } from "solid-js";
import { useSearchParams } from "@solidjs/router";
import type { Review } from "../core/types.ts";
import { createLiveStore } from "./events.ts";
import { endpoint } from "./address.ts";

export interface ReviewApi {
  (): Review | undefined;
  error: () => string | undefined;
  /** The `?round=` parameter; undefined means the latest round. */
  round: () => string | undefined;
  /** The shown round is the live one: comments can be added. */
  isLatest: () => boolean;
  /** `path` (may carry a query and a `#hash`) in the shown round; `round` switches to another one. */
  link: (path: string, round?: string) => string;
}

const ReviewContext = createContext<ReviewApi>();

export function ReviewProvider(props: { children: JSX.Element }) {
  const [params] = useSearchParams<{ round?: string; diff?: string }>();
  const url = () => {
    const q = new URLSearchParams();
    if (params.round) q.set("round", params.round);
    if (params.diff === "full") q.set("full", "1");
    return endpoint(`review?${q}`);
  };
  const store = createLiveStore<Review>(url, "reload", "id");
  const latestId = () => store.get()?.rounds.at(-1)?.id;
  const review: ReviewApi = Object.assign(() => store.get(), {
    error: store.error,
    round: () => params.round,
    isLatest: () => !params.round || params.round === latestId(),
    link: (path: string, round = params.round) => {
      const url = new URL(path, location.origin);
      if (round && round !== latestId()) url.searchParams.set("round", round);
      return url.pathname + url.search + url.hash;
    },
  });
  return <ReviewContext.Provider value={review}>{props.children}</ReviewContext.Provider>;
}

export function useReview(): ReviewApi {
  const ctx = useContext(ReviewContext);
  if (!ctx) throw new Error("useReview outside ReviewProvider");
  return ctx;
}
