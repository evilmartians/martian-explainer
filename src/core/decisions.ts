import { renderInline, renderMarkdown } from "./aspect.ts";
import type { Breadcrumb, DecisionView } from "./types.ts";

/** The logged decisions as the Decisions page shows them. */
export function renderDecisions(entries: Breadcrumb[]): DecisionView[] {
  return entries.map(({ alternatives, ...e }) => ({
    ...e,
    questionHtml: renderInline(e.question),
    answerHtml: renderInline(e.answer),
    ...(alternatives ? { alternatives: alternatives.map((a) => ({ ...a, optionHtml: renderInline(a.option), ...(a.note ? { noteHtml: renderInline(a.note) } : {}) })) } : {}),
    ...(e.reason ? { reasonHtml: renderMarkdown(e.reason) } : {}),
    ...(e.details ? { detailsHtml: renderMarkdown(e.details) } : {}),
  }));
}
