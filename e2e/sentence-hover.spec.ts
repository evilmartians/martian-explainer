import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// Pointing at aspect text lights the sentence under the pointer (a CSS custom highlight, nothing is selected)
// and brings up the selection popover by the line pointed at. A real selection takes over from it, and the
// keys C, E and R do what the popover's buttons do.

const popover = (page: Page) => page.locator(".selection-popover");
const activeQuote = (page: Page) => page.locator(".margin-card.active .margin-quote");

/** The text of the lit sentence, or null when none is. */
const lit = (page: Page) =>
  page.evaluate(() => {
    const ranges = [...((CSS as any).highlights.get("mex-sentence") ?? [])] as Range[];
    return ranges.length ? ranges[0].toString().replace(/\s+/g, " ") : null;
  });

/** A point of the window on the words `text` of `paragraph`. */
async function pointOn(paragraph: Locator, text: string) {
  return paragraph.evaluate((p, text) => {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const at = node.data.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const r = range.getClientRects()[0];
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    throw new Error(`"${text}" is not in the paragraph`);
  }, text);
}

/** Moves the pointer onto the words `text` of `paragraph`, as a hand does: in a few steps. */
async function pointAt(page: Page, paragraph: Locator, text: string) {
  const { x, y } = await pointOn(paragraph, text);
  await page.mouse.move(x - 12, y + 3);
  await page.mouse.move(x, y, { steps: 4 });
}

const FIRST = "Small fixes, no rework.";
const SECOND = /^Cancelling an order now asks .* silently doing nothing\.$/;

async function mainPage(page: Page, url: string) {
  await page.goto(url);
  const p = page.locator(".aspect-card .prose p").first();
  await expect(p).toBeVisible();
  return p;
}

async function aspectPage(page: Page, url: string) {
  await page.goto(url);
  await page.locator(".aspect-card h2 a").first().click();
  const p = page.locator(".aspect-text .prose p").first();
  await expect(p).toBeVisible();
  return p;
}

for (const [name, open] of [
  ["main page", mainPage],
  ["aspect page", aspectPage],
] as const) {
  test(`${name}: pointing at a sentence lights it and brings up its actions, without selecting`, async ({ page, mex }) => {
    const p = await open(page, mex.url);
    await pointAt(page, p, "asks for confirmation");
    await expect(popover(page)).toBeVisible();
    expect(await lit(page)).toMatch(SECOND);
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);

    // Another sentence: lit at once, in place of the first.
    await pointAt(page, p, "Small fixes");
    await expect.poll(() => lit(page)).toBe(FIRST);
    await expect(popover(page)).toBeVisible();

    await popover(page).getByRole("button", { name: "Comment" }).click();
    await expect(activeQuote(page)).toHaveText(FIRST);
    await expect(page.locator(".margin-card textarea")).toBeFocused();
    await expect(popover(page)).toBeHidden();
    expect(await lit(page)).toBeNull();
  });
}

/** Two frames on: the page has done its work for the last move of the pointer. */
const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

test("the actions stay while the pointer travels to them over other text", async ({ page, mex }) => {
  const p = await mainPage(page, mex.url);
  // On the second line of the paragraph: the way up to the actions crosses the line above.
  await pointAt(page, p, "silently doing nothing");
  await expect(popover(page)).toBeVisible();
  const sentence = await lit(page);

  const box = (await popover(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
  await page.waitForTimeout(400);
  await expect(popover(page)).toBeVisible();
  expect(await lit(page)).toBe(sentence);

  // And back down from them to the sentence.
  const { x, y } = await pointOn(p, "silently doing nothing");
  await page.mouse.move(x, y, { steps: 15 });
  await settled(page);
  await expect(popover(page)).toBeVisible();
  expect(await lit(page)).toBe(sentence);
});

test("the lit sentence and its actions go at once when the pointer leaves the text for somewhere else", async ({ page, mex }) => {
  const p = await mainPage(page, mex.url);
  const end = await p.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = range.getClientRects();
    const last = rects[rects.length - 1];
    return { x: last.right, y: last.top + last.height / 2 };
  });

  // Sideways, into the blank after the end of the last line: under the actions, but no nearer to them.
  await pointAt(page, p, "doing nothing");
  await expect(popover(page)).toBeVisible();
  await page.mouse.move(end.x + 40, end.y, { steps: 6 });
  await settled(page);
  expect(await popover(page).count()).toBe(0);
  expect(await lit(page)).toBeNull();

  // Down, away from the actions.
  await pointAt(page, p, "doing nothing");
  await expect(popover(page)).toBeVisible();
  await page.mouse.move(end.x - 60, end.y + 24, { steps: 6 });
  await settled(page);
  expect(await popover(page).count()).toBe(0);
  expect(await lit(page)).toBeNull();

  // Towards the actions, then turning back before reaching them.
  await pointAt(page, p, "asks for confirmation");
  await expect(popover(page)).toBeVisible();
  const from = await pointOn(p, "asks for confirmation");
  const box = (await popover(page).boundingBox())!;
  await page.mouse.move(from.x, box.y + box.height + 2, { steps: 4 }); // in the gap under them
  await settled(page);
  await expect(popover(page)).toBeVisible();
  await page.mouse.move(from.x + 300, box.y + box.height + 2, { steps: 8 }); // and off sideways
  await settled(page);
  expect(await popover(page).count()).toBe(0);
  expect(await lit(page)).toBeNull();
});

test("a selection takes over from the lit sentence", async ({ page, mex }) => {
  const p = await mainPage(page, mex.url);
  await pointAt(page, p, "asks for confirmation");
  await expect(popover(page)).toBeVisible();

  // Drag over the first sentence, starting on the lit one's neighbour.
  const from = await pointOn(p, "Small");
  const to = await pointOn(p, "rework");
  await page.mouse.move(from.x - 16, from.y);
  await page.mouse.down();
  await expect(popover(page)).toBeHidden();
  expect(await lit(page)).toBeNull();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();

  await expect(popover(page)).toBeVisible();
  expect(await lit(page)).toBeNull();
  const selected = await page.evaluate(() => getSelection()!.toString());
  expect(selected).toMatch(/^Small fixes, no re/);

  // With text selected, pointing at another sentence lights nothing: the popover is the selection's.
  await pointAt(page, p, "asks for confirmation");
  await page.waitForTimeout(300);
  expect(await lit(page)).toBeNull();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(selected);
  await popover(page).getByRole("button", { name: "Comment" }).click();
  await expect(activeQuote(page)).toHaveText(selected.trim());
});

test("C comments on the lit sentence", async ({ page, mex }) => {
  const p = await aspectPage(page, mex.url);
  await pointAt(page, p, "Small fixes");
  await expect(popover(page)).toBeVisible();
  await page.keyboard.press("c");
  await expect(activeQuote(page)).toHaveText(FIRST);
  await expect(page.locator(".margin-card textarea")).toBeFocused();
  await expect(page.locator(".margin-card textarea")).toHaveValue(""); // the key is not typed into the box
  await expect(popover(page)).toBeHidden();
  expect(await mex.threads()).toEqual([]);
});

for (const [key, request] of [
  ["e", "Explain this, or tell me more about it."],
  ["r", "Say this again in different words: it is not clear what it means."],
] as const) {
  test(`${key.toUpperCase()} sends its request about the lit sentence`, async ({ page, mex }) => {
    const p = await mainPage(page, mex.url);
    await pointAt(page, p, "Small fixes");
    await expect(popover(page)).toBeVisible();
    await page.keyboard.press(key);
    await expect(popover(page)).toBeHidden();
    await expect(page.locator(".margin-card .message.user")).toContainText(request);
    const threads = await mex.threads();
    expect(threads.map((t) => t.anchor)).toEqual([expect.objectContaining({ kind: "text", quote: FIRST })]);
    expect(threads[0].messages.map((m) => m.text)).toEqual([request]);
  });
}

test("the keys act on a selection too, and are text in a comment box", async ({ page, mex }) => {
  const p = await mainPage(page, mex.url);
  const from = await pointOn(p, "Small");
  const to = await pointOn(p, "rework");
  await page.mouse.move(from.x - 16, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect(popover(page)).toBeVisible();
  const selected = (await page.evaluate(() => getSelection()!.toString())).trim();
  await page.keyboard.press("c");
  await expect(activeQuote(page)).toHaveText(selected);

  // Typing in the box with a sentence lit: the letters go into the box.
  const box = page.locator(".margin-card textarea");
  await expect(box).toBeFocused();
  await pointAt(page, p, "asks for confirmation");
  await expect(popover(page)).toBeVisible();
  await page.keyboard.type("rec");
  await expect(box).toHaveValue("rec");
  expect(await mex.threads()).toEqual([]);
});

test("Escape puts the lit sentence's actions away", async ({ page, mex }) => {
  const p = await mainPage(page, mex.url);
  await pointAt(page, p, "asks for confirmation");
  await expect(popover(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toBeHidden();
  expect(await lit(page)).toBeNull();
});
