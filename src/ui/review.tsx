// Client-side source of truth: the Review object from `/api/review`,
// refetched whenever the server reports that the review directory changed.

import { createContext, useContext, type JSX } from "solid-js";
import type { Review } from "../core/types.ts";
import { createLiveStore } from "./events.ts";

export interface ReviewApi {
  (): Review | undefined;
  error: () => string | undefined;
}

const ReviewContext = createContext<ReviewApi>();

export function ReviewProvider(props: { children: JSX.Element }) {
  const store = createLiveStore<Review>("/api/review", "reload", "id");
  const review = Object.assign(() => store.get(), { error: store.error });
  return <ReviewContext.Provider value={review}>{props.children}</ReviewContext.Provider>;
}

export function useReview(): ReviewApi {
  const ctx = useContext(ReviewContext);
  if (!ctx) throw new Error("useReview outside ReviewProvider");
  return ctx;
}
