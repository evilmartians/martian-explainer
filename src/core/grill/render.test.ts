import { test } from "node:test";
import assert from "node:assert/strict";
import { recommendationOf, takeComplexity } from "./questions.ts";
import { renderDescription } from "./render.ts";

/** The rendered description with the warning signs shortened: `{medium: <reason>}`, `{high: <reason>}`. */
const shown = (markdown: string) =>
  renderDescription(markdown).replace(
    /<span class="grill-costly (medium|high)" tabindex="0"><span class="grill-costly-tip" role="tooltip"><strong>(Moderate|High) implementation complexity<\/strong>(?:<br>)?(.*?)<\/span><\/span>/g,
    (_, level: string, title: string, why: string) => (assert.equal(title, level === "high" ? "High" : "Moderate"), `{${level}: ${why}}`),
  );

test("options of medium and high complexity are marked after their text, a low one is not", () => {
  assert.equal(
    shown("- [low] private\n- [Medium: two `lists`] `shared`\n- [High: needs an `acl` table] with roles\n- neither"),
    "<ul>\n<li>private</li>\n<li><code>shared</code> {medium: two <code>lists</code>}</li>\n<li>with roles {high: needs an <code>acl</code> table}</li>\n<li>neither</li>\n</ul>\n",
  );
  // A loose list, an option with a list of its own, a high one that does not say why.
  assert.equal(shown("- [medium] a\n\n- b"), "<ul>\n<li><p>a {medium: }</p>\n</li>\n<li><p>b</p>\n</li>\n</ul>\n");
  assert.equal(shown("- [high] a\n  - b"), "<ul>\n<li>a {high: }<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n");
  // Only where an option starts.
  assert.equal(shown("[low] is a word\n\n- set [low] here"), "<p>[low] is a word</p>\n<ul>\n<li>set [low] here</li>\n</ul>\n");
});

test("a reason may have brackets, and a marker never closed stays text of its own option", () => {
  assert.equal(shown("- [high: touches `app/[[...id]]/page.tsx` and rows[0]] shared"), "<ul>\n<li>shared {high: touches <code>app/[[...id]]/page.tsx</code> and rows[0]}</li>\n</ul>\n");
  assert.equal(shown("- [high: needs a migration\n- [low] keep the storage"), "<ul>\n<li>[high: needs a migration</li>\n<li>keep the storage</li>\n</ul>\n");
});

test("a marker may stand in the option's bold; a link is not a marker", () => {
  assert.equal(shown("- **[high: a new table] shared** with all"), "<ul>\n<li><strong>shared</strong> with all {high: a new table}</li>\n</ul>\n");
  assert.equal(takeComplexity("**[high: a new table]** shared")!.text, "shared");
  assert.equal(takeComplexity("[Medium](https://medium.com) for publishing"), null);
  assert.equal(takeComplexity("[lowest] price"), null);
});

test("the recommendation, and the answer \"Agree\" makes of it, carry no marker", () => {
  const description = "Which?\n\n- [high: a[0] moves] shared\n\n**Recommended:** [high: a[0] moves] shared,\nfor all\n\nMore.";
  assert.equal(recommendationOf(description), "shared, for all");
  assert.match(renderDescription(description), /<strong>Recommended:<\/strong> shared,\nfor all<\/p>/);
  assert.equal(recommendationOf("**Recommended:** [Medium](https://medium.com) for publishing"), "[Medium](https://medium.com) for publishing");
  assert.equal(recommendationOf("**Recommended:**\n\nMore."), undefined);
  assert.equal(recommendationOf("No advice."), undefined);
});
