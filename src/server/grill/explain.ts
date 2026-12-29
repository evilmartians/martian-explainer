import type { Answerer } from "../answerer.ts";
import type { GrillComments } from "./comments.ts";

/**
 * The questions the user adds are explained by the answerer from now on: each
 * gets what the agent's own questions come with, the explanation, the options
 * and a recommendation. A job of its own kind, so it does not wait for the
 * chats, nor they for it; one that fails can be retried on the page.
 */
export function explainQuestions(answerer: Answerer, comments: GrillComments, round: string) {
  comments.explainWith((id) =>
    answerer.run({
      kind: "question",
      round,
      subject: String(id),
      message: async () => JSON.stringify(comments.toExplain(id)),
      accept: (text) => comments.explain(id, text),
    }),
  );
}
