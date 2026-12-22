import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { reopen } from "./serve.ts";

// A comment on a passage is on exactly the words selected, whatever markdown they are written in and however
// often they come in the text. Checked with selections picked at random (from a fixed seed, so a run can be
// repeated) in an aspect that says the same few words in every kind of formatting.

const QUESTION = "Does markdown break quotes";

const ASPECT = `# ${QUESTION}

The handler **retries** the request; the handler *retries* the \`request\` again. Tom &amp; Jerry — "retries"&nbsp;the request 😀😀 retries.

- [Retries](#retries): the handler retries the request

  Likely: the handler retries the request
- plain item the handler retries

---

## Retries

The handler retries the request.
The handler retries the request<br>the handler retries.

> The handler retries the request, quoted. **The** *handler* ~~retries~~ [the request](https://example.com).

| the handler | retries |
| --- | --- |
| the handler | retries |
| the handler | retries the request |

1. the handler
   - retries the request
   - retries the request
2. the handler retries
- [ ] the handler retries
- [x] the handler retries

\`\`\`ts
// the handler retries the request
const retries = handler.retries; // the handler retries the request
\`\`\`

\`\`\`mermaid
graph TD; handler-->retries;
\`\`\`

@diff src/api/orders.ts:23-31

The handler retries the request after the diff.

@thread 01/1

<details><summary>the handler retries</summary>the handler retries the request, hidden</details>

Line one the handler retries
line two the handler retries the request. Fin 😀 retries 👨‍👩‍👧 retries é retries.

## Retries

The handler retries the request. The handler retries the request. The handler retries the request. The handler retries the request. The handler retries the request.
`;

interface Outcome {
  /** Selections that brought up the popover and were commented on. */
  made: number;
  /** Selections with nothing to comment on: no popover, as expected. */
  none: number;
  failures: unknown[];
}

/**
 * Makes `count` selections in the text of the aspect (`holder`), each from a random place to one up to a few
 * words or, every fourth time, up to several paragraphs further, and presses "Comment" on each. The passage
 * the page then marks must be the selected text: the same words, inside the selection. What a comment quotes
 * is worked out here on its own: the selected characters outside diffs, threads and the page's labels.
 */
async function commentAtRandom(page: Page, holder: ReturnType<Page["locator"]>, count: number): Promise<Outcome> {
  return holder.evaluate(async (holder, count) => {
    const NOT_TEXT = ".diff, .margin, .thread-ref, [data-unquoted]";
    const LABEL = "[data-unquoted]";
    // A selection that starts in one of these is not a comment on the text.
    const NO_COMMENT = ".diff, .thread, .margin";
    const squash = (s: string) => s.replace(/\s+/g, " ").trim();
    const inside = (n: Text, selector: string) => !!n.parentElement!.closest(selector);
    const part = (n: Text, r: Range) => n.data.slice(n === r.startContainer ? r.startOffset : 0, n === r.endContainer ? r.endOffset : n.length);
    const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const marked = () => [...((CSS as any).highlights.get("mex-quote") ?? [])] as Range[];
    const commentButton = () => [...document.querySelectorAll<HTMLButtonElement>(".selection-popover button")].find((b) => b.textContent === "Comment");

    const nodes: Text[] = [];
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    /** The text of `r` that a comment can quote. */
    const quotable = (r: Range) => squash(nodes.filter((n) => r.intersectsNode(n) && !inside(n, NOT_TEXT)).map((n) => part(n, r)).join(""));

    // Every place a selection can start or end at: between any two characters on show, also inside a
    // diff or half way through an emoji.
    const places: Array<{ node: Text; offset: number }> = [];
    for (const node of nodes) {
      const whole = document.createRange();
      whole.selectNodeContents(node);
      if (whole.getClientRects().length === 0) continue;
      for (let offset = 0; offset <= node.length; offset++) places.push({ node, offset });
    }
    // Selections start in the text itself, so that most of them are comments.
    const starts = places.map((p, i) => (inside(p.node, NOT_TEXT) ? -1 : i)).filter((i) => i >= 0);

    let seed = 20261209;
    const random = (below: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % below);

    const outcome = { made: 0, none: 0, failures: [] as unknown[] };
    for (let i = 0; i < count; i++) {
      const from = starts[random(starts.length)];
      const to = Math.min(places.length - 1, from + 1 + random(i % 4 === 0 ? 900 : 25));
      const range = document.createRange();
      range.setStart(places[from].node, places[from].offset);
      range.setEnd(places[to].node, places[to].offset);
      const selected = quotable(range);
      const expected = squash(selected.slice(0, 500));
      const first = nodes.find((n) => range.intersectsNode(n) && !inside(n, LABEL) && part(n, range).trim());
      const commentable = expected !== "" && !!first && !inside(first, NO_COMMENT);

      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      await new Promise((done) => setTimeout(done, 5));
      const button = commentButton();
      if (!commentable) {
        outcome.none++;
        if (button) outcome.failures.push({ i, problem: "a popover for nothing to comment on", selected: selected.slice(0, 80) });
        continue;
      }
      if (!button) {
        outcome.failures.push({ i, problem: "no popover", expected: expected.slice(0, 80) });
        continue;
      }
      button.click();
      await frames();
      outcome.made++;

      const card = document.querySelector<HTMLElement>(".margin-card.active");
      const quote = squash(card?.querySelector(".margin-quote")?.textContent ?? "");
      const marks = marked();
      const mark = marks[0];
      const ok =
        !!card &&
        !card.hidden &&
        marks.length === 1 &&
        quote === expected &&
        quotable(mark) === expected &&
        range.comparePoint(mark.startContainer, mark.startOffset) === 0 &&
        range.comparePoint(mark.endContainer, mark.endOffset) === 0;
      if (!ok) {
        outcome.failures.push({ i, problem: "not the selected text", expected: expected.slice(0, 80), quote: quote.slice(0, 80), marked: mark ? quotable(mark).slice(0, 80) : null, marks: marks.length, hidden: card?.hidden });
      }
      [...(card?.querySelectorAll("button") ?? [])].find((b) => b.textContent!.trim() === "Cancel")?.click();
      await frames();
    }
    return outcome;
  }, count);
}

test("a comment is on the selected words, whatever markdown they are written in", async ({ page, mex }) => {
  test.setTimeout(120_000);
  await writeFile(path.join(mex.dir, "02/aspects/05-markdown.md"), ASPECT);
  await reopen(mex);

  // The summary, on the main page.
  await page.goto(mex.url);
  const card = page.locator(".aspect-card", { hasText: QUESTION });
  await expect(card.locator(".prose p").first()).toBeVisible();
  const summary = await commentAtRandom(page, card, 120);
  expect(summary.failures).toEqual([]);
  expect(summary.made).toBeGreaterThan(80);

  // The summary and the details, with a diff, a diagram and a thread of the first round among them.
  await card.locator("h2 a").click();
  const text = page.locator(".aspect-text");
  await expect(text.locator(".diff").first()).toBeVisible();
  await expect(text.locator(".thread-ref").first()).toBeVisible();
  const whole = await commentAtRandom(page, text, 240);
  expect(whole.failures).toEqual([]);
  expect(whole.made).toBeGreaterThan(160);
});
