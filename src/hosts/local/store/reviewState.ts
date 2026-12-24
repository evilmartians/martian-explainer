import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { saveJson } from "./save.ts";

/** A slice the reviewer asked for with "+". */
export interface AskedSlice {
  id: string;
  round: string;
  question: string;
}

/** The Codex session that runs a review and has ended its turn (see server/wake.ts). */
export interface Wake {
  /** The id of the session (`CODEX_THREAD_ID`). */
  thread: string;
  /** When it went to wait, in ms. */
  at: number;
}

/** Who opened the review: the agent that runs it, and how its headless sessions are started. */
export interface OpenedBy {
  /** A key of `AGENTS`. */
  agent?: string;
  /** The agent's process, when it could be found: its exit is shown in the UI. */
  agentPid?: number;
  answerModel?: string;
  explainModel?: string;
}

/**
 * What the server has to know of a review besides its rounds, so that one
 * started anew goes on where the last one stopped, however that ended.
 */
export interface ReviewState extends OpenedBy {
  /** "Finish review" was pressed in `round`; `taken`: the agent has got the event. */
  finished?: { round: string; at: string; taken: boolean };
  /** The agent has ended its turn and gets a message when there is something for it. */
  wake?: Wake;
  /** The slices the reviewer asked for that are not written yet. */
  asked?: AskedSlice[];
  /** A grill's "Find more questions" (see grill/comments.ts). */
  more?: "asked" | "taken";
}

/** `state.json` in the review's directory. */
export const STATE_FILE = "state.json";

export class SavedState {
  private file: string;
  private state: ReviewState;

  constructor(reviewDir: string) {
    this.file = path.join(reviewDir, STATE_FILE);
    this.state = read(this.file);
  }

  get(): Readonly<ReviewState> {
    return this.state;
  }

  /** Changes some of it, `undefined` taking a part away; on disk when this returns. */
  set(change: Partial<ReviewState>) {
    const next = { ...this.state, ...change };
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    saveJson(this.file, next);
  }
}

function read(file: string): ReviewState {
  if (!existsSync(file)) return {};
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    return state && typeof state === "object" ? state : {};
  } catch {
    return {}; // damaged by hand: the rounds and the comments are not in it
  }
}
