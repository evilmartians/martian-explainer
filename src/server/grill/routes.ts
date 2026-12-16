import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderMarkdown } from "../../core/aspect.ts";
import { IDEA_FILE } from "../../core/grill/start.ts";
import type { GrillInfo } from "../../core/grill/types.ts";
import { HttpError } from "../comments.ts";
import type { GrillComments } from "./comments.ts";

export interface GrillContext {
  comments: GrillComments;
  /** The grill's one round, with `idea.md`. */
  roundDir: string;
  /** The agent in the terminal is at work: it has just added a question. */
  agentWorks: () => void;
}

/**
 * The routes of a grill, all under `/api/grill`: what the page shows besides
 * the threads, and what it does to the questions. Returns the response's
 * body, or undefined for a route that is not one of these.
 *
 *   GET  /api/grill                        the idea (`GrillInfo`)
 *   POST /api/grill/questions              a new question: the agent's (`mex question`) or the user's own
 *   POST /api/grill/questions/more         "Find more questions"
 *   POST /api/grill/questions/<id>/agree   "Agree": the recommendation is the answer
 *   POST /api/grill/questions/<id>/skip    "No decision" (`{skipped: false}`: "Take up again")
 *   POST /api/grill/answers                the answers edited in the "Finish" dialog, before `/api/finish`
 */
export async function grillRoute(route: string, body: () => Promise<Record<string, unknown>>, { comments, roundDir, agentWorks }: GrillContext): Promise<unknown | undefined> {
  if (route === "GET /api/grill") {
    const file = path.join(roundDir, IDEA_FILE);
    return { ideaHtml: existsSync(file) ? renderMarkdown(readFileSync(file, "utf8")) : "" } satisfies GrillInfo;
  }
  if (route === "POST /api/grill/questions") {
    const { title, description, by } = await body();
    if (typeof title !== "string" || !title.trim()) throw new HttpError(400, "the question is required");
    if (by === "agent") agentWorks();
    return comments.ask({ title: title.trim(), ...(typeof description === "string" && description.trim() ? { description: description.trim() } : {}) }, by === "agent" ? "agent" : "user");
  }
  if (route === "POST /api/grill/questions/more") {
    comments.findMore();
    return { ok: true };
  }
  if (route === "POST /api/grill/answers") {
    const { answers } = await body();
    const edited = Object.entries(answers && typeof answers === "object" ? answers : {}).filter((e): e is [string, string] => typeof e[1] === "string");
    comments.setAnswers(Object.fromEntries(edited));
    return { ok: true };
  }
  const question = route.match(/^POST \/api\/grill\/questions\/(\d+)\/(agree|skip)$/);
  if (question?.[2] === "agree") return comments.agree(Number(question[1]));
  if (question) return comments.skip(Number(question[1]), (await body()).skipped !== false);
  return undefined;
}
