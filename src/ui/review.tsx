// Client-side source of truth: the Review object from `/api/review`,
// refetched whenever the server reports that the review directory changed.

import { createContext, createResource, onCleanup, useContext, type JSX, type Resource } from "solid-js";
import type { Review } from "../core/types.ts";
import { onServerEvent } from "./events.ts";

const ReviewContext = createContext<Resource<Review>>();

export function ReviewProvider(props: { children: JSX.Element }) {
  const [review, { refetch }] = createResource<Review>(async () => {
    const res = await fetch("/api/review");
    if (!res.ok) throw new Error(`GET /api/review: ${res.status}`);
    return res.json();
  });
  onCleanup(onServerEvent("reload", () => void refetch()));

  return <ReviewContext.Provider value={review}>{props.children}</ReviewContext.Provider>;
}

export function useReview(): Resource<Review> {
  const ctx = useContext(ReviewContext);
  if (!ctx) throw new Error("useReview outside ReviewProvider");
  return ctx;
}
