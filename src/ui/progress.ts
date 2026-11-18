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
  /**
   * The agent is not writing any more, so the rest will not come: its
   * process has exited (`gone`) or it has been silent for too long (`silent`).
   */
  stopped: "gone" | "silent" | null;
}

/**
 * Null when nothing is missing, and once the agent is in its `mex wait` loop:
 * it has finished writing then, so a missing file (e.g. a misnamed one) is
 * not announced as still coming.
 */
export function useProgress(): () => Progress | null {
  const review = useReview();
  const comments = useComments();
  return () => {
    const r = review();
    const agent = comments.state()?.agent;
    if (!r || !review.isLatest() || r.pending.length === 0 || agent === "waiting" || comments.state()?.finished) return null;
    const left = r.pending.length;
    const total = Math.max(r.declared, left);
    return { done: total - left, total, left, stopped: agent === "gone" || agent === "silent" ? agent : null };
  };
}
