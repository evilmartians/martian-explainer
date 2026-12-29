// The types of a grill (`/mex:grill`, see start.ts): everything the feature
// adds to the review's own types (../types.ts), which only names them.

import type { Thread } from "../types.ts";

/**
 * The anchor of a grill's question. Its thread is the question itself: it
 * exists before anything is said in it, and holds the answer (`Thread.grill`).
 */
export interface GrillAnchor {
  kind: "grill";
  /** The question in a line. */
  title: string;
}

/** A thread that is a question of a grill. */
export type GrillThread = Thread & { anchor: GrillAnchor; grill: GrillQuestion };

/**
 * An open question about a grilled idea, beyond its title. It is `irrelevant`
 * when another answer made it moot, `answered` once it has an `answer`,
 * `skipped` when it was left with no decision (only in a grill of an earlier
 * version, which had a button for it), `open` otherwise (see `grillStatus`). Whoever answers the thread notes the answer when the
 * user has decided (`@answer:`, see notes.ts); the user can also write it in
 * the "Finish" dialog.
 */
export interface GrillQuestion {
  /** What is to be decided and why it matters, with the options (each starting with a marker: its predicted complexity and whether it is recommended, `[high: <why>]`, `[low, recommended: <why>]`, see `takeMarker`); markdown. */
  description?: string;
  /** `description` rendered, a medium or high complexity of an option under it, with the reason; filled in by the server. */
  descriptionHtml?: string;
  /** Who asked: the agent (at the start, or as a follow-up of an answer) or the user. */
  by: "agent" | "user";
  /**
   * The user added it, and the agent has not written its explanation, options
   * and recommendation yet; they go into `description`, after the user's words.
   */
  unexplained?: true;
  /** The user's decision, as an instruction that stands on its own. */
  answer?: string;
  /** `answer` rendered as inline markdown; filled in by the server. */
  answerHtml?: string;
  /**
   * The decision makes the change more complex than it had to be, somewhat
   * (`medium`) or significantly (`high`): what it adds, shown as a warning under the answer. Whoever answers
   * the thread writes it (`@complexity`); it goes when the
   * answer changes.
   */
  complexity?: { level: "medium" | "high"; text: string; /** `text` rendered as inline markdown; filled in by the server. */ html: string };
  /** Left with no decision, in a grill of an earlier version: it does not matter, or the agent may decide. Nothing sets it any more. */
  skipped?: boolean;
  /**
   * The answer to another question made this one moot: why, and the id of
   * that question. Whoever answers that thread notes it (`@irrelevant`); the
   * page labels the question and lists it after the rest. The user takes it
   * up again, or an answer to it does.
   */
  irrelevant?: { reason: string; by: number };
  /**
   * What the answers to other questions mean for this one: it is partly
   * answered there, an option is ruled out, it depends on that decision.
   * At most one note per answered question (`by`); whoever answers that
   * thread writes it (`@note`).
   */
  context?: GrillNote[];
}

/** A note on a question that the answer to another one (`by`, its id) left there. */
export interface GrillNote {
  text: string;
  /** `text` rendered as inline markdown; filled in by the server. */
  html: string;
  by: number;
}

export type GrillStatus = "open" | "answered" | "skipped" | "irrelevant";

/** A question as the agent is told of it: where it stands, and the answer when it has one. */
export interface GrillSummary {
  id: number;
  title: string;
  status: GrillStatus;
  answer?: string;
  /** What the answer adds in complexity, as `medium: <what>` or `high: <what>` (`GrillQuestion.complexity`). */
  complexity?: string;
  /** For an `irrelevant` one: why. */
  reason?: string;
  /** The notes other answers left on it (`GrillQuestion.context`). */
  context?: string[];
}

/** What a comment event (`mex wait`) carries more when its thread is a grill's question. */
export interface GrillCommentInfo {
  /** The question: its description and where it stands, as the others are told (`GrillSummary`): its status, the answer noted so far, the notes other answers left on it. */
  question?: Pick<GrillQuestion, "description"> & Omit<GrillSummary, "id" | "title">;
  /** The other questions on the list; their `id` is how an answer marks one as irrelevant or leaves a note on it. */
  others?: GrillSummary[];
}

/** What the `finished` event carries more in a grill: every question with where it ended up. */
export interface GrillFinishedInfo {
  questions?: GrillSummary[];
}

/** The event of a grill alone: the user asked for more questions ("Find more questions"). `questions` are the ones on the list, with the answers so far. */
export interface GrillMoreEvent {
  type: "more";
  questions: GrillSummary[];
}

/** What `/api/threads` tells more in a grill. */
export interface GrillThreadsInfo {
  /** The user asked for more questions and the agent has not come back from looking for them: `asked` until it takes the request, then `taken`. */
  findingMore?: "asked" | "taken";
  /** The questions of the user whose explanation is being written, by thread id; with the reason for one that failed, until it is asked for again (`grill/questions/<id>/explain`). */
  explaining?: Record<number, { error?: string }>;
}

/** `GET /api/grill` */
export interface GrillInfo {
  /** The idea being grilled (`idea.md`), rendered as markdown. */
  ideaHtml: string;
}
