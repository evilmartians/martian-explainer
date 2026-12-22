// The decision log of the shown round's branch from `decisions`,
// refetched when the agent logs more and when the review changes (a new round
// may be of another branch, under the same URL). Shared by the nav (the
// count) and the Decisions page.

import { createContext, onCleanup, useContext, type JSX } from "solid-js";
import type { Decisions } from "../core/types.ts";
import { createLiveStore, onServerEvent } from "./events.ts";
import { useReview } from "./review.tsx";
import { endpoint } from "./address.ts";

const DecisionsContext = createContext<() => Decisions | undefined>();

export function DecisionsProvider(props: { children: JSX.Element }) {
  const review = useReview();
  const store = createLiveStore<Decisions>(() => endpoint(`decisions${review.round() ? `?round=${review.round()}` : ""}`), "decisions", "id");
  onCleanup(onServerEvent("reload", () => void store.refetch()));
  return <DecisionsContext.Provider value={store.get}>{props.children}</DecisionsContext.Provider>;
}

export function useDecisions(): () => Decisions | undefined {
  const ctx = useContext(DecisionsContext);
  if (!ctx) throw new Error("useDecisions outside DecisionsProvider");
  return ctx;
}
