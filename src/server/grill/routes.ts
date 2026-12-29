import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderMarkdown } from "../../core/aspect.ts";
import { IDEA_FILE } from "../../hosts/local/store/grill.ts";
import type { GrillInfo } from "../../core/grill/types.ts";
import { HttpError } from "../comments.ts";
import type { GrillComments } from "./comments.ts";

export interface GrillContext {
  comments: GrillComments;
  /** The grill's one round, with `idea.md`. */
  roundDir: string;
  /** The agent in the terminal is at work: it has just added a question. */
  agentWorks: () => void;
  /** Has the explanation of a question written again, after it failed; false when there is none to write. */
  retryExplanation: (threadId: number) => boolean;
}

/**
 * The routes of a grill, all under `/grill`: what the page shows besides
 * the threads, and what it does to the questions. Returns the response's
 * body, or undefined for a route that is not one of these.
 *
 *   GET  /grill                        the idea (`GrillInfo`)
 *   POST /grill/questions              a new question: the agent's (`mex question`) or the user's own
 *   POST /grill/questions/more         "Find more questions"
 *   POST /grill/questions/<id>/explain "Retry" on a question of the user's whose explanation could not be written
 *   POST /grill/questions/<id>/agree   "Accept recommendation": the recommendation is the answer
 *   POST /grill/questions/<id>/reopen  "Take up again"
 *   POST /grill/answers                the answers edited in the "Finish" dialog, before `/finish`
 */
export async function grillRoute(route: string, body: () => Promise<Record<string, unknown>>, { comments, roundDir, agentWorks, retryExplanation }: GrillContext): Promise<unknown | undefined> {
  if (route === "GET /grill") {
    const file = path.join(roundDir, IDEA_FILE);
    return { ideaHtml: existsSync(file) ? renderMarkdown(readFileSync(file, "utf8")) : "" } satisfies GrillInfo;
  }
  if (route === "POST /grill/questions") {
    const { title, description, by } = await body();
    if (typeof title !== "string" || !title.trim()) throw new HttpError(400, "the question is required");
    if (by === "agent") agentWorks();
    return comments.ask({ title: title.trim(), ...(typeof description === "string" && description.trim() ? { description: description.trim() } : {}) }, by === "agent" ? "agent" : "user");
  }
  if (route === "POST /grill/questions/more") {
    comments.findMore();
    return { ok: true };
  }
  if (route === "POST /grill/answers") {
    const { answers } = await body();
    const edited = Object.entries(answers && typeof answers === "object" ? answers : {}).filter((e): e is [string, string] => typeof e[1] === "string");
    comments.setAnswers(Object.fromEntries(edited));
    return { ok: true };
  }
  const question = route.match(/^POST \/grill\/questions\/(\d+)\/(agree|reopen|explain)$/);
  if (question?.[2] === "agree") return comments.agree(Number(question[1]));
  if (question?.[2] === "explain") {
    if (!retryExplanation(Number(question[1]))) throw new HttpError(404, "nothing to explain again for this question");
    return { ok: true };
  }
  if (question) return comments.reopen(Number(question[1]));
  return undefined;
}
