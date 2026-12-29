// What the page of a grill asks of the server (server/grill/routes.ts). The
// questions themselves are threads: they come with `useComments()`, which
// hears of every change, so nothing is refetched here.

import { createResource } from "solid-js";
import type { GrillInfo } from "../../core/grill/types.ts";
import { postJson } from "../events.ts";
import { endpoint } from "../address.ts";

/** The idea being grilled. It does not change while the page is open. */
export function useGrillInfo() {
  const [info] = createResource(async (): Promise<GrillInfo> => (await fetch(endpoint("grill"))).json());
  return info;
}

/** The user adds a question of their own. */
export const askQuestion = (title: string, description: string) => postJson(endpoint("grill/questions"), { title, description });

/** Asks again for the explanation of a question of the user's, which could not be written. */
export const explainAgain = (id: number) => postJson(endpoint(`grill/questions/${id}/explain`), {});

/** Asks the agent to look for more questions, with the answers so far in hand. */
export const findMoreQuestions = () => postJson(endpoint("grill/questions/more"), {});

/** "Accept recommendation": takes the agent's recommendation as the answer. */
export const agree = (id: number) => postJson(endpoint(`grill/questions/${id}/agree`), {});

/** "Take up again" on a question that was set aside. */
export const reopen = (id: number) => postJson(endpoint(`grill/questions/${id}/reopen`), {});

/** The answers written or edited in the "Finish" dialog, by question id; sent before the grill is finished. */
export const setAnswers = (answers: Record<number, string>) => postJson(endpoint("grill/answers"), { answers });
