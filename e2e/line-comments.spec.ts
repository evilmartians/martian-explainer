import type { Locator, Page } from "@playwright/test";
import { expect, test, type Mex } from "./fixtures.ts";

// Comments on lines of the diff, on the Code page. The fixture's live round
// changes src/api/orders.ts like this (keys are `data-line-key`s):
//
//   new:20 … new:22   unchanged
//   old:23 … old:25   deleted
//   new:23 … new:30   added
//   new:31 …          unchanged

const FILE = "src/api/orders.ts";

const file = (page: Page) => page.locator(`section.diff[data-path="${FILE}"]`);
const row = (page: Page, key: string) => file(page).locator(`tr.line[data-line-key="${key}"]`);
/** The line-number cell a comment starts from (unified view). */
const gutter = (page: Page, key: string) => row(page, key).locator("td.num").first();
/** The row right below a line, where its threads and composer go. */
const below = (page: Page, key: string) => row(page, key).locator("xpath=following-sibling::tr[1]");
const composer = (page: Page) => page.locator(".line-composer");
const selectionFrame = (page: Page) => page.locator(".line-frame:not(.hover)");

async function openCode(page: Page, mex: Mex, query = "") {
  await page.goto(`${mex.url}code${query}`);
  await expect(file(page)).toBeVisible();
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error(`${locator} has no box`);
  return b;
}

/** Presses on `from`, moves to `to` in steps, and keeps the button down. */
async function startDrag(page: Page, from: Locator, to: Locator) {
  const a = await box(from);
  const b = await box(to);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
}

async function drag(page: Page, from: Locator, to: Locator) {
  await startDrag(page, from, to);
  await page.mouse.up();
}

/** `frame` spans vertically from the top of `first` to the bottom of `last`. */
async function expectFrameAround(frame: Locator, first: Locator, last: Locator) {
  const top = (await box(first)).y;
  const bottom = await box(last).then((b) => b.y + b.height);
  await expect.poll(async () => Math.abs((await box(frame)).y - top)).toBeLessThanOrEqual(2);
  await expect.poll(async () => await box(frame).then((f) => Math.abs(f.y + f.height - bottom))).toBeLessThanOrEqual(2);
}

async function submit(page: Page, text: string) {
  await composer(page).locator("textarea").fill(text);
  await composer(page).getByRole("button", { name: "Comment" }).click();
  await expect(composer(page)).toHaveCount(0);
}

test("clicking a line number opens a comment on that line and saves it", async ({ page, mex }) => {
  await openCode(page, mex);
  await gutter(page, "new:24").click();

  await expect(below(page, "new:24").locator(".line-composer")).toBeVisible();
  await expect(composer(page).locator(".range-label")).toHaveCount(0);
  await expectFrameAround(selectionFrame(page), row(page, "new:24"), row(page, "new:24"));

  const button = composer(page).getByRole("button", { name: "Comment" });
  await expect(button).toBeDisabled();
  await composer(page).locator("textarea").fill("Why a doc comment here?");
  await expect(button).toBeEnabled();
  await button.click();

  await expect(below(page, "new:24").locator(".line-thread")).toContainText("Why a doc comment here?");
  await expect(selectionFrame(page)).toHaveCount(0);
  expect((await mex.threads()).map((t) => t.anchor)).toEqual([{ kind: "line", file: FILE, side: "new", line: 24 }]);
});

test("a click on another line starts a new one-line selection, not a range", async ({ page, mex }) => {
  // Closing the first composer moves the rows below it up under the pointer;
  // that must not count as a drag.
  await openCode(page, mex);
  await gutter(page, "old:23").click();
  await expect(below(page, "old:23").locator(".line-composer")).toBeVisible();

  await gutter(page, "new:23").click();

  await expect(composer(page)).toHaveCount(1);
  await expect(below(page, "new:23").locator(".line-composer")).toBeVisible();
  await expect(composer(page).locator(".range-label")).toHaveCount(0);
  await expectFrameAround(selectionFrame(page), row(page, "new:23"), row(page, "new:23"));
});

test("dragging along the line numbers selects a range", async ({ page, mex }) => {
  await openCode(page, mex);
  await startDrag(page, gutter(page, "new:26"), gutter(page, "new:29"));

  // While dragging: the frame follows, the composer waits for the release.
  await expect(page.locator("body")).toHaveClass(/selecting-lines/);
  await expectFrameAround(selectionFrame(page), row(page, "new:26"), row(page, "new:29"));
  await expect(composer(page)).toHaveCount(0);

  await page.mouse.up();
  await expect(page.locator("body")).not.toHaveClass(/selecting-lines/);
  await expect(below(page, "new:29").locator(".line-composer")).toBeVisible();
  await expect(composer(page).locator(".range-label")).toHaveText("Lines 26–29");

  await submit(page, "Split this up?");
  await expect(below(page, "new:29").locator(".line-thread .range-label")).toHaveText("Lines 26–29");
  expect((await mex.threads())[0].anchor).toEqual({ kind: "line", file: FILE, side: "new", line: 29, startSide: "new", startLine: 26 });
});

test("dragging upwards selects the same range", async ({ page, mex }) => {
  await openCode(page, mex);
  await drag(page, gutter(page, "new:29"), gutter(page, "new:26"));

  await expect(below(page, "new:29").locator(".line-composer")).toBeVisible();
  await expect(composer(page).locator(".range-label")).toHaveText("Lines 26–29");
});

test("a range can run from deleted lines into added ones", async ({ page, mex }) => {
  await openCode(page, mex);
  await drag(page, gutter(page, "old:24"), gutter(page, "new:24"));

  await expect(composer(page).locator(".range-label")).toHaveText("Deleted line 24 to line 24");
  await expectFrameAround(selectionFrame(page), row(page, "old:24"), row(page, "new:24"));

  await submit(page, "Old and new side by side");
  expect((await mex.threads())[0].anchor).toEqual({ kind: "line", file: FILE, side: "new", line: 24, startSide: "old", startLine: 24 });
});

test("shift+click extends the selection and keeps the draft", async ({ page, mex }) => {
  await openCode(page, mex);
  await gutter(page, "new:26").click();
  await composer(page).locator("textarea").fill("Draft so far");

  await gutter(page, "new:28").click({ modifiers: ["Shift"] });

  await expect(composer(page)).toHaveCount(1);
  await expect(below(page, "new:28").locator(".line-composer")).toBeVisible();
  await expect(composer(page).locator(".range-label")).toHaveText("Lines 26–28");
  await expect(composer(page).locator("textarea")).toHaveValue("Draft so far");
});

test("Escape cancels the comment and clears the selection", async ({ page, mex }) => {
  await openCode(page, mex);
  await drag(page, gutter(page, "new:26"), gutter(page, "new:28"));
  await expect(composer(page)).toBeVisible();

  await composer(page).locator("textarea").press("Escape");

  await expect(composer(page)).toHaveCount(0);
  await expect(selectionFrame(page)).toHaveCount(0);
});

test("pointing at a saved range comment lights its line numbers", async ({ page, mex }) => {
  await openCode(page, mex);
  await drag(page, gutter(page, "new:26"), gutter(page, "new:29"));
  await submit(page, "Range to point at");
  await page.mouse.move(5, 500);
  await expect(file(page).locator("tr.thread-hover")).toHaveCount(0);

  await page.locator(".line-thread").hover();

  for (const key of ["new:26", "new:27", "new:28", "new:29"]) await expect(row(page, key)).toHaveClass(/\bthread-hover\b/);
  await expect(row(page, "new:25")).not.toHaveClass(/\bthread-hover\b/);
  await expect(row(page, "new:30")).not.toHaveClass(/\bthread-hover\b/);

  await page.mouse.move(5, 500);
  await expect(file(page).locator("tr.thread-hover")).toHaveCount(0);
});

test("the reply box of a line comment takes text", async ({ page, mex }) => {
  await openCode(page, mex);
  await gutter(page, "new:24").click();
  await composer(page).locator("textarea").evaluate((el) => (el.dataset.box = "first"));
  await submit(page, "First question");

  // The box the comment was written in is now the reply box of its thread: the conversation goes on without a click.
  const thread = page.locator(".line-thread");
  await expect(thread.locator("textarea")).toBeFocused();
  await expect(thread.locator("textarea")).toHaveAttribute("data-box", "first");
  await expect(thread.locator("textarea")).toHaveValue("");
  const button = thread.getByRole("button", { name: "Comment" });
  await expect(button).toBeDisabled();
  await thread.locator("textarea").fill("A follow-up");
  await expect(button).toBeEnabled();
});

test("the box stays when the server's event about the new thread gets here before the response", async ({ page, mex }) => {
  // With an agent answering, the `threads` event and the response to the comment arrive together, in either order.
  await page.route("**/api/reviews/*/threads", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    await new Promise((done) => setTimeout(done, 400));
    await route.fulfill({ response });
  });
  await openCode(page, mex);
  await gutter(page, "new:24").click();
  await composer(page).locator("textarea").evaluate((el) => (el.dataset.box = "first"));
  await composer(page).locator("textarea").fill("First question");
  await composer(page).locator("textarea").press("ControlOrMeta+Enter");

  const thread = page.locator(".line-thread");
  await expect(thread.locator(".message.user")).toContainText("First question");
  await expect(thread.locator("textarea")).toHaveAttribute("data-box", "first");
  await expect(thread.locator("textarea")).toBeFocused();
  await expect(page.locator(".line-thread")).toHaveCount(1);
});

test("the box stays when a thread of a round seen before has the id of the new one", async ({ page, mex }) => {
  // Every round counts its threads from 1: round 01 has a thread 1, and so will the live round.
  await openCode(page, mex, "?round=01");
  await expect(page.locator(".line-thread").first()).toBeVisible();
  await page.locator(".round-picker").selectOption("02");
  await expect(page).not.toHaveURL(/round=/);
  await expect(page.locator(".line-thread")).toHaveCount(0);
  // The threads of the round get here before its diff: wait for the diff too (2 files, round 01 has 5),
  // or the click lands in round 01's file, which is thrown away when the diff arrives.
  await expect(page.locator("section.diff")).toHaveCount(2);

  await gutter(page, "new:24").click();
  await composer(page).locator("textarea").evaluate((el) => (el.dataset.box = "first"));
  await submit(page, "First question");

  expect((await mex.threads()).map((t) => t.id)).toEqual([1]);
  const thread = page.locator(".line-thread");
  await expect(thread.locator(".message.user")).toContainText("First question");
  await expect(thread.locator("textarea")).toHaveAttribute("data-box", "first");
  await expect(thread.locator("textarea")).toBeFocused();
  await expect(thread).toHaveCount(1);
});

test("c comments on all the lines of the current change", async ({ page, mex }) => {
  await openCode(page, mex);
  await page.keyboard.press("j");
  await page.keyboard.press("c");

  await expect(below(page, "new:30").locator(".line-composer")).toBeVisible();
  await expect(composer(page).locator(".range-label")).toHaveText("Deleted line 23 to line 30");
});

test("in the split view a drag down the deleted side frames only that side", async ({ page, mex }) => {
  await openCode(page, mex, "?mode=split");
  const cell = (key: string) => file(page).locator(`td.num[data-line-key="${key}"]`);
  await drag(page, cell("old:23"), cell("old:25"));

  await expect(composer(page).locator(".range-label")).toHaveText("Deleted lines 23–25");
  const table = await box(file(page).locator(".diff-body"));
  await expect.poll(async () => (await box(selectionFrame(page))).width).toBeLessThan(table.width * 0.6);
  await expect.poll(async () => Math.abs((await box(selectionFrame(page))).x - table.x)).toBeLessThanOrEqual(2);
});

test("a past round takes no new line comments", async ({ page, mex }) => {
  await openCode(page, mex, "?round=01");
  await expect(file(page).locator(".add-comment")).toHaveCount(0);

  await file(page).locator("tr.line td.num").first().click();

  await expect(composer(page)).toHaveCount(0);
  await expect(selectionFrame(page)).toHaveCount(0);
});
