import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// Selecting a passage of aspect text brings up the "Comment" popover, wherever
// the drag ends: selecting a paragraph from its end back to its start often
// overshoots past the text, out of the element the selection is watched in.

const popover = (page: Page) => page.locator(".selection-popover");

/**
 * Drags from just past the end of `paragraph` back to (x, y) given relative to its first line's left edge.
 * Starting 1px inside the last glyph instead lands on its edge with some fonts (Geist's full stop), where
 * Chrome does not start a selection at all.
 */
async function dragBack(page: Page, paragraph: ReturnType<Page["locator"]>, dx: number, dy: number) {
  const r = await paragraph.evaluate((p) => {
    const range = document.createRange();
    range.selectNodeContents(p);
    const rects = range.getClientRects();
    const first = rects[0], last = rects[rects.length - 1];
    return { sx: first.left, sy: first.top + first.height / 2, ex: last.right + 1, ey: last.top + last.height / 2 };
  });
  await page.mouse.move(r.ex, r.ey);
  await page.mouse.down();
  await page.mouse.move(r.sx + dx, r.sy + dy, { steps: 12 });
  await page.mouse.up();
}

/** The popover is up and "Comment" quotes the whole of `paragraph`. */
async function expectQuoteOf(page: Page, paragraph: ReturnType<Page["locator"]>) {
  await expect(popover(page)).toBeVisible();
  await popover(page).getByRole("button", { name: "Comment" }).click();
  const text = (await paragraph.innerText()).replace(/\s+/g, " ").trim();
  await expect(page.locator(".margin-card.active .margin-quote")).toContainText(text.slice(0, 40));
  await expect(page.locator(".margin-card.active .margin-quote")).toContainText(text.slice(-40));
}

for (const [name, dx, dy] of [
  ["at the start", 1, 0],
  ["left of the text", -30, 0],
  ["far left, outside the column", -400, 0],
  ["above, on the heading", 0, -30],
  ["above and left", -60, -40],
] as const) {
  test(`main page: selecting a paragraph backwards, released ${name}`, async ({ page, mex }) => {
    await page.goto(mex.url);
    const p = page.locator(".aspect-card .prose p").first();
    await expect(p).toBeVisible();
    await dragBack(page, p, dx, dy);
    await expectQuoteOf(page, p);
  });

  test(`aspect page: selecting a paragraph backwards, released ${name}`, async ({ page, mex }) => {
    await page.goto(mex.url);
    await page.locator(".aspect-card h2 a").first().click();
    const p = page.locator(".aspect-text .prose p").first();
    await expect(p).toBeVisible();
    await dragBack(page, p, dx, dy);
    await expectQuoteOf(page, p);
    await expect(page.locator(".margin-card.active .margin-quote")).not.toContainText(await page.locator("h1").innerText());
  });
}

test("the box of a comment on a passage stays, focused, as the reply box of its thread", async ({ page, mex }) => {
  await page.goto(mex.url);
  await page.locator(".aspect-card h2 a").first().click();
  const p = page.locator(".aspect-text .prose p").first();
  await expect(p).toBeVisible();
  await dragBack(page, p, 1, 0);
  await popover(page).getByRole("button", { name: "Comment" }).click();

  const box = page.locator(".margin-card textarea");
  await expect(box).toBeFocused();
  await box.evaluate((el) => (el.dataset.box = "first"));
  await box.fill("What does this mean?");
  await box.press("ControlOrMeta+Enter");

  const card = page.locator(".margin-card", { has: page.locator(".message.user") });
  await expect(card.locator(".message.user")).toContainText("What does this mean?");
  await expect(card.locator("button.margin-card-head")).toBeVisible();
  await expect(card.locator("textarea")).toBeFocused();
  await expect(card.locator("textarea")).toHaveAttribute("data-box", "first");
  await expect(card.locator("textarea")).toHaveValue("");
});

/**
 * Selects the first or the last `word` of the text in `root`, as a drag over it would, and returns how many
 * times the word is there and where the selected one is on the page.
 */
async function selectWord(page: Page, root: ReturnType<Page["locator"]>, word: string, which: "first" | "last") {
  return root.evaluate(
    (el, { word, which }) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const found: Array<{ node: Text; at: number }> = [];
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (node.parentElement!.closest(".diff, .margin, .thread-ref")) continue;
        for (let at = node.data.indexOf(word); at >= 0; at = node.data.indexOf(word, at + 1)) found.push({ node, at });
      }
      const { node, at } = found.at(which === "first" ? 0 : -1)!;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      node.parentElement!.scrollIntoView({ block: "center" });
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return { count: found.length, top: range.getBoundingClientRect().top + scrollY, scrollY };
    },
    { word, which },
  );
}

/** `card` sits at the height `top` of the page. */
async function expectCardAt(page: Page, card: ReturnType<Page["locator"]>, top: number) {
  await expect.poll(async () => Math.abs((await card.boundingBox())!.y + (await page.evaluate(() => scrollY)) - top)).toBeLessThan(40);
}

const ADDRESSED = "review comments were addressed";

test("a comment on words that also come earlier in the text sits by the ones selected", async ({ page, mex }) => {
  await page.goto(mex.url);
  await page.locator(".aspect-card h2 a", { hasText: ADDRESSED }).click();
  const text = page.locator(".aspect-text");
  await expect(text.locator(".prose p").first()).toBeVisible();
  const selected = await selectWord(page, text, "asked", "last");
  expect(selected.count).toBeGreaterThan(1);

  await popover(page).getByRole("button", { name: "Comment" }).click();
  const card = page.locator(".margin-card.active");
  await expect(card.locator(".margin-quote")).toHaveText("asked");
  // The card is at the height of the selected words, and the page has not gone up to the first ones.
  await expectCardAt(page, card, selected.top);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(selected.scrollY - 100);

  await card.locator("textarea").fill("Asked where?");
  await card.locator("textarea").press("ControlOrMeta+Enter");
  await expect(page.locator(".margin-card .message.user")).toContainText("Asked where?");
  const [thread] = await mex.threads();
  expect(thread.anchor).toMatchObject({ kind: "text", quote: "asked", before: expect.stringMatching(/third comment $/) });
  await page.reload();
  await expectCardAt(page, page.locator(".margin-card"), selected.top);

  // On the details, so not on the main page.
  await page.goto(mex.url);
  await expect(page.locator(".aspect-card .prose p").first()).toBeVisible();
  await expect(page.locator(".margin-card")).toBeHidden();
});

test("an aspect's heading on the main page is not text to comment on, so a quote is found the same on both pages", async ({ page, mex }) => {
  await page.goto(mex.url);
  const aspect = page.locator(".aspect-card", { hasText: ADDRESSED });
  await expect(aspect.locator(".prose p").first()).toBeVisible();

  // "addressed" is in the heading and in the summary.
  const inHeading = await selectWord(page, aspect.locator("h2"), "addressed", "first");
  expect(inHeading.count).toBe(1);
  await page.waitForTimeout(100);
  await expect(popover(page)).toBeHidden();

  const selected = await selectWord(page, aspect.locator(".prose"), "addressed", "first");
  await popover(page).getByRole("button", { name: "Comment" }).click();
  const box = page.locator(".margin-card.active textarea");
  await box.fill("By whom?");
  await box.press("ControlOrMeta+Enter");
  const card = page.locator(".margin-card", { has: page.locator(".message.user") });
  await expect(card.locator(".message.user")).toContainText("By whom?");
  await expectCardAt(page, card, selected.top);
  // What it follows is text of the aspect, which the heading is not part of.
  const [thread] = await mex.threads();
  expect(thread.anchor).toMatchObject({ kind: "text", quote: "addressed", before: "Of the three comments, two were " });

  await aspect.locator("h2 a").click();
  const text = page.locator(".aspect-text");
  await expect(text.locator(".prose p").first()).toBeVisible();
  const there = await selectWord(page, text, "addressed", "first");
  await expectCardAt(page, card, there.top);
});

test("a selection running over an embedded diff quotes the text on both sides of it, and is found again", async ({ page, mex }) => {
  await page.goto(mex.url);
  await page.locator(".aspect-card h2 a", { hasText: ADDRESSED }).click();
  const text = page.locator(".aspect-text");
  await expect(text.locator(".diff").first()).toBeVisible();

  // From the last words of the paragraph above the first diff to the first words of the one below it.
  const selected = await text.evaluate((root) => {
    const diff = root.querySelector(".diff")!;
    const paragraphs = [...root.querySelectorAll(".prose p")];
    const above = paragraphs.filter((p) => p.compareDocumentPosition(diff) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)!;
    const below = paragraphs.find((p) => p.compareDocumentPosition(diff) & Node.DOCUMENT_POSITION_PRECEDING)!;
    const texts = (el: Element) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      while (walker.nextNode()) nodes.push(walker.currentNode as Text);
      return nodes;
    };
    const from = texts(above).filter((t) => t.length >= 8).at(-1)!;
    const to = texts(below).find((t) => t.length >= 12)!;
    const range = document.createRange();
    range.setStart(from, from.length - 8);
    range.setEnd(to, 12);
    above.scrollIntoView({ block: "center" });
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    const start = document.createRange();
    start.setStart(from, from.length - 8);
    start.setEnd(from, from.length);
    return { head: from.data.slice(-8).trim(), tail: to.data.slice(0, 12).trim(), top: start.getBoundingClientRect().top + scrollY };
  });

  await popover(page).getByRole("button", { name: "Comment" }).click();
  const card = page.locator(".margin-card.active");
  await expect(card.locator(".margin-quote")).toContainText(selected.head);
  await expect(card.locator(".margin-quote")).toContainText(selected.tail);
  await expect(card.locator(".margin-quote")).not.toContainText(/Open in Code|Viewed|@@/);
  // By the selection, not at the top of the aspect as a quote that is not found.
  await expectCardAt(page, card, selected.top);
});
