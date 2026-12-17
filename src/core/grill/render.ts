// The description of a grill's question as the page shows it. Used by the
// server alone: the UI gets the HTML, and does not carry the markdown parser.

import { Lexer, type Token, type Tokens } from "marked";
import { markdown } from "../aspect.ts";
import { plainRecommendation, takeMarker } from "./questions.ts";

/**
 * The options are list items that may start with a marker (see `takeMarker`):
 * the recommended one stands out and has a badge. Under an option is its
 * complexity, a small bar graph with the level, and the reason.
 * The level is not shown for a low one: a mark on every option is clutter, and
 * the ones worth noticing are the costly ones.
 */
const described = markdown({
  renderer: {
    listitem(item) {
      const [first, ...rest] = item.tokens;
      if (item.task || (first?.type !== "text" && first?.type !== "paragraph")) return false;
      const option = takeMarker((first as Tokens.Text).text);
      if (!option) return false;
      const inline = (source: string) => Lexer.lexInline(source, this.parser.options);
      const html = (text: string) => ({ type: "html", raw: text, text, block: false }) as Tokens.HTML;
      const tokens: Token[] = inline(option.text);
      if (option.recommended) {
        tokens.unshift(html("<strong>"));
        // Held to the last word, so that the badge never stands on a line alone.
        tokens.push(html('</strong>&nbsp;<span class="grill-option-recommended">Recommended</span>'));
      }
      const level = option.level === "high" ? "High" : option.level === "medium" ? "Medium" : "";
      const said = [
        ...(level ? [`<span class="grill-complexity-level ${option.level}">${level} complexity${option.why ? "." : ""}</span>`] : []),
        ...(option.why ? [`<span>${this.parser.parseInline(inline(option.why))}</span>`] : []),
      ];
      if (said.length) tokens.push(html(` <span class="grill-complexity">${said.join(" ")}</span>`));
      return `<li>${this.parser.parse([{ ...first, tokens } as Token, ...rest], item.loose)}</li>\n`;
    },
  },
});

export function renderDescription(description: string): string {
  return described.parse(plainRecommendation(description), { async: false }) as string;
}
