// What the page of a grill asks of the server (server/grill/routes.ts). The
// questions themselves are threads: they come with `useComments()`, which
// hears of every change, so nothing is refetched here.

import { createResource } from "solid-js";
import type { GrillInfo } from "../../core/grill/types.ts";
import { postJson } from "../events.ts";

/** The idea being grilled. It does not change while the page is open. */
export function useGrillInfo() {
  const [info] = createResource(async (): Promise<GrillInfo> => (await fetch("/api/grill")).json());
  return info;
}

/** The user adds a question of their own. */
export const askQuestion = (title: string, description: string) => postJson("/api/grill/questions", { title, description });

/** Asks the agent to look for more questions, with the answers so far in hand. */
export const findMoreQuestions = () => postJson("/api/grill/questions/more", {});

/** "Agree": takes the agent's recommendation as the answer. */
export const agree = (id: number) => postJson(`/api/grill/questions/${id}/agree`, {});

/** "No decision" on a question; `false` takes it up again. */
export const skip = (id: number, skipped: boolean) => postJson(`/api/grill/questions/${id}/skip`, { skipped });

/** The answers written or edited in the "Finish" dialog, by question id; sent before the grill is finished. */
export const setAnswers = (answers: Record<number, string>) => postJson("/api/grill/answers", { answers });
