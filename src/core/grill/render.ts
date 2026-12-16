// The description of a grill's question as the page shows it. Used by the
// server alone: the UI gets the HTML, and does not carry the markdown parser.

import { Lexer, type Token, type Tokens } from "marked";
import { markdown } from "../aspect.ts";
import { plainRecommendation, takeComplexity } from "./questions.ts";

/**
 * The options are list items that may start with their predicted complexity
 * (see `takeComplexity`), shown as a badge after their text, amber for a
 * medium one and red for a high one, with the reason under it.
 * Nothing for a low one: a mark on every option is clutter, and the ones worth
 * noticing are the costly ones.
 */
const described = markdown({
  renderer: {
    listitem(item) {
      const [first, ...rest] = item.tokens;
      if (item.task || (first?.type !== "text" && first?.type !== "paragraph")) return false;
      const option = takeComplexity((first as Tokens.Text).text);
      if (!option) return false;
      const inline = (source: string) => Lexer.lexInline(source, this.parser.options);
      const tokens: Token[] = inline(option.text);
      const mark =
        option.level === "low"
          ? ""
          : `<span class="grill-option-complexity"><span class="grill-option-level ${option.level}">${option.level === "high" ? "High" : "Medium"} complexity</span>${option.why ? ` <span>${this.parser.parseInline(inline(option.why))}</span>` : ""}</span>`;
      if (mark) tokens.push({ type: "html", raw: mark, text: ` ${mark}`, block: false } as Tokens.HTML);
      return `<li>${this.parser.parse([{ ...first, tokens } as Token, ...rest], item.loose)}</li>\n`;
    },
  },
});

export function renderDescription(description: string): string {
  return described.parse(plainRecommendation(description), { async: false }) as string;
}
