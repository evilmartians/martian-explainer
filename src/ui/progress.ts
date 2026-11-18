// Whether the agent is still writing the aspects of the shown round, and how
// far it is. Shared by the "Review" tab (spinner + counter) and the main page.

import { useReview } from "./review.tsx";
import { useComments } from "./comments.tsx";

export interface Progress {
  /** Aspects already written (including those with nothing to show). */
  done: number;
  /** Aspects `aspects.md` declares. */
  total: number;
  left: number;
}

/**
 * Null when nothing is being generated. Once the agent is in its `mex wait`
 * loop it has finished writing, so a missing file (e.g. a misnamed one) does
 * not keep the indicator forever.
 */
export function useProgress(): () => Progress | null {
  const review = useReview();
  const comments = useComments();
  return () => {
    const r = review();
    if (!r || !review.isLatest() || r.pending.length === 0 || comments.state()?.agentWaiting) return null;
    const left = r.pending.length;
    const total = Math.max(r.declared, left);
    return { done: total - left, total, left };
  };
}
