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

for (const width of [1400, 790]) {
  test(`the popover of a selection at the edge of the text stays clear of the window's edges (${width}px wide)`, async ({ page, mex }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(mex.url);
    const p = page.locator(".aspect-card .prose p").first();
    await expect(p).toBeVisible();
    // The first word of a paragraph: centred on it, the popover would run past the left edge.
    const word = await p.evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 0);
      range.setEnd(el.firstChild!, 3);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.dblclick(word.x, word.y);
    await expect(popover(page)).toBeVisible();
    await expect.poll(async () => (await popover(page).boundingBox())!.x).toBeGreaterThanOrEqual(8);
    const box = (await popover(page).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
    expect(box.y + box.height).toBeLessThanOrEqual(word.y); // still above the word
  });
}
