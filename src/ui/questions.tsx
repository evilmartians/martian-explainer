// The pages that answer the reviewer's own questions (the header's "+"), from
// `/api/questions`: refetched while one is being written, when the review
// changes (their snippets are of its diff) and when the window gets the focus
// back (their code is the project's as it is now). Shared by the nav (a tab per
// page), the page itself and whatever tells where a comment was left.

import { createContext, onCleanup, useContext, type JSX } from "solid-js";
import type { QuestionPage, QuestionsState } from "../core/types.ts";
import { createLiveStore, onServerEvent, postJson } from "./events.ts";
import { useReview } from "./review.tsx";

export interface QuestionsApi {
  (): QuestionsState | undefined;
  pages: () => QuestionPage[];
  /** Asks for a page; resolves with its id once it is listed. */
  ask: (question: string) => Promise<string>;
  /** Asks again for a page that could not be written. */
  retry: (id: string) => Promise<void>;
}

const QuestionsContext = createContext<QuestionsApi>();

export function QuestionsProvider(props: { children: JSX.Element }) {
  const review = useReview();
  const store = createLiveStore<QuestionsState>(() => `/api/questions${review.round() ? `?round=${review.round()}` : ""}`, "questions", "id");
  onCleanup(onServerEvent("reload", () => void store.refetch()));
  // A page may show a conversation, and "Finish review" closes the questions too.
  onCleanup(onServerEvent("threads", () => void store.refetch()));
  // The code on the pages is the project's as it is now: looked at again when the reviewer comes back from the editor.
  const onFocus = () => void store.refetch();
  window.addEventListener("focus", onFocus);
  onCleanup(() => window.removeEventListener("focus", onFocus));
  const api: QuestionsApi = Object.assign(() => store.get(), {
    pages: () => store.get()?.pages ?? [],
    ask: async (question: string) => {
      const { id } = await postJson<{ id: string }>("/api/questions", { question });
      await store.refetch();
      return id;
    },
    retry: async (id: string) => {
      await postJson(`/api/questions/${encodeURIComponent(id)}/retry`, {});
      await store.refetch();
    },
  });
  return <QuestionsContext.Provider value={api}>{props.children}</QuestionsContext.Provider>;
}

export function useQuestions(): QuestionsApi {
  const ctx = useContext(QuestionsContext);
  if (!ctx) throw new Error("useQuestions outside QuestionsProvider");
  return ctx;
}
