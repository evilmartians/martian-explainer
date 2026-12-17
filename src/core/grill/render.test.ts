import { test } from "node:test";
import assert from "node:assert/strict";
import { recommendationOf, takeMarker } from "./questions.ts";
import { renderDescription } from "./render.ts";

/** The rendered description with the warnings shortened: `{medium: <reason>}`, `{high: <reason>}`. */
const shown = (markdown: string) =>
  renderDescription(markdown).replace(
    /<span class="grill-complexity"><span class="grill-complexity-level (medium|high)">(Medium|High) complexity(?:<\/span>|\.<\/span> <span>(.*?)<\/span>)<\/span>/g,
    (_, level: string, title: string, why = "") => (assert.equal(title.toLowerCase(), level), `{${level}: ${why}}`),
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

test("the recommended option stands out, with the reason under it", () => {
  const badge = '<span class="grill-option-recommended">Recommended</span>';
  assert.equal(
    renderDescription("- [low, recommended: Only a `user_id`.] private\n- [recommended] b"),
    `<ul>\n<li><strong>private</strong>&nbsp;${badge} <span class="grill-complexity"><span>Only a <code>user_id</code>.</span></span></li>\n<li><strong>b</strong>&nbsp;${badge}</li>\n</ul>\n`,
  );
  assert.equal(shown("- [Recommended, high: a new table] a"), `<ul>\n<li><strong>a</strong>&nbsp;${badge} {high: a new table}</li>\n</ul>\n`);
  assert.deepEqual(takeMarker("[medium, recommended: why] a"), { level: "medium", recommended: true, why: "why", text: "a" });
});

test("the marked option is the recommendation, before a paragraph that names one", () => {
  assert.equal(recommendationOf("Which?\n\n- [low] a\n- [medium, recommended: b[0] moves.] b,\n  for `all`\n- c\n\n**Recommended:** c"), "b, for `all`. b[0] moves.");
  assert.equal(recommendationOf("- [low, recommended: Nobody asked.] Never!\n- b"), "Never! Nobody asked.");
  assert.equal(recommendationOf("1. [recommended] a\n2. b"), "a");
  assert.equal(recommendationOf("- [low] a\n- b"), undefined);
});

test("a reason may have brackets, and a marker never closed stays text of its own option", () => {
  assert.equal(shown("- [high: touches `app/[[...id]]/page.tsx` and rows[0]] shared"), "<ul>\n<li>shared {high: touches <code>app/[[...id]]/page.tsx</code> and rows[0]}</li>\n</ul>\n");
  assert.equal(shown("- [high: needs a migration\n- [low] keep the storage"), "<ul>\n<li>[high: needs a migration</li>\n<li>keep the storage</li>\n</ul>\n");
});

test("a marker may stand in the option's bold; a link is not a marker", () => {
  assert.equal(shown("- **[high: a new table] shared** with all"), "<ul>\n<li><strong>shared</strong> with all {high: a new table}</li>\n</ul>\n");
  assert.equal(takeMarker("**[high: a new table]** shared")!.text, "shared");
  assert.equal(takeMarker("[Medium](https://medium.com) for publishing"), null);
  assert.equal(takeMarker("[lowest] price"), null);
  // Slips of the one who writes it by hand.
  assert.deepEqual(takeMarker("[low recommended: why] a"), { level: "low", recommended: true, why: "why", text: "a" });
  assert.deepEqual(takeMarker("[Moderate: why] a"), { level: "medium", why: "why", text: "a" });
});

test("the recommendation, and the answer \"Accept recommendation\" makes of it, carry no marker", () => {
  const description = "Which?\n\n- [high: a[0] moves] shared\n\n**Recommended:** [high: a[0] moves] shared,\nfor all\n\nMore.";
  assert.equal(recommendationOf(description), "shared, for all");
  assert.match(renderDescription(description), /<strong>Recommended:<\/strong> shared,\nfor all<\/p>/);
  assert.equal(recommendationOf("**Recommended:** [Medium](https://medium.com) for publishing"), "[Medium](https://medium.com) for publishing");
  assert.equal(recommendationOf("**Recommended:**\n\nMore."), undefined);
  assert.equal(recommendationOf("No advice."), undefined);
});
