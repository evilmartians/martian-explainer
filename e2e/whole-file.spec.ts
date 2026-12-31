import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The Code page shows the hunks and the lines around them, or, file by file,
// every line. The fixture's live round changes lines 20-33 of the 35-line
// src/api/orders.ts; the full file comes from the round's source/ snapshot.

const FILE = "src/api/orders.ts";

const file = (page: Page) => page.locator(`section.diff[data-path="${FILE}"]`);
const lines = (page: Page) => file(page).locator("tr.line");
const wholeFile = (page: Page) => file(page).getByRole("button", { name: "Whole file" });
const changesOnly = (page: Page) => file(page).getByRole("button", { name: "Changes only" });
const hunks = (page: Page) => file(page).locator("tr.hunk");

test("Whole file shows every line of that file only, Changes only goes back to the hunks", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(hunks(page).first()).toBeVisible();
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toHaveCount(0);

  const others = await page.locator(`section.diff:not([data-path="${FILE}"]) tr.hunk`).count();
  expect(others).toBeGreaterThan(0);
  await wholeFile(page).click();
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toBeVisible();
  await expect(file(page).locator('tr.line[data-line-key="new:35"]')).toBeVisible();
  await expect(hunks(page)).toHaveCount(0);
  await expect(page.locator(`section.diff:not([data-path="${FILE}"]) tr.hunk`)).toHaveCount(others);
  const whole = await lines(page).count();

  await changesOnly(page).click();
  await expect(hunks(page).first()).toBeVisible();
  expect(await lines(page).count()).toBeLessThan(whole);
});

test("f switches the file the reader is in", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(hunks(page).first()).toBeVisible();
  await page.keyboard.press("j");
  const change = file(page).locator("tr.chg-focus").first();
  const key = await change.getAttribute("data-line-key");
  const top = (await change.boundingBox())!.y;
  await page.keyboard.press("f");
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toBeAttached();
  // The change being read stays the current one, where it was on the screen.
  await expect(change).toHaveAttribute("data-line-key", key!);
  expect(Math.abs((await change.boundingBox())!.y - top)).toBeLessThan(2);
  await expect(page.locator(".change-pos")).toHaveText("change 1 of 3");
  await page.keyboard.press("f");
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toHaveCount(0);
});

test("a file without its full version says why it stays in hunks", async ({ page, mex }) => {
  // As the server sends a file whose version on disk does not match the diff.
  await page.route("**/api/reviews/*/review*", async (route) => {
    const body = await (await route.fetch()).json();
    for (const f of [...body.diff, ...(body.fullDiff ?? [])]) if (f.path === FILE) delete f.lineCount;
    await route.fulfill({ json: body });
  });
  await page.goto(`${mex.url}code`);
  await expect(hunks(page).first()).toBeVisible();
  await expect(wholeFile(page)).toBeDisabled();
  await expect(wholeFile(page)).toHaveAttribute("title", /The full file is not available/);
  await page.keyboard.press("j");
  await page.keyboard.press("f");
  await expect(page.locator(".toast")).toContainText("The full file is not available");
});

test("a failed load of the whole file says so", async ({ page, mex }) => {
  await page.route("**/api/reviews/*/source*", (route) => route.fulfill({ status: 500, json: { error: "boom" } }));
  await page.goto(`${mex.url}code`);
  await wholeFile(page).click();
  const error = file(page).getByText("Cannot show the whole file: boom");
  await expect(error).toHaveCount(1);
  await expect(error).toBeVisible();
  await expect(hunks(page).first()).not.toContainText("Cannot");

  await changesOnly(page).click();
  await expect(error).toHaveCount(0);
});

test("a deleted file, shown whole by its diff, does not offer it", async ({ page, mex }) => {
  await page.goto(`${mex.url}code?diff=full`);
  const deleted = page.locator('section.diff[data-path="src/ui/legacy.css"]');
  await expect(deleted.locator("tr.line").first()).toBeVisible();
  await expect(deleted.locator("button.whole-file")).toHaveCount(0);
});

test("Whole file on a collapsed file opens it", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await file(page).locator(".diff-header").click();
  await expect(file(page)).toHaveClass(/\bcollapsed\b/);
  await wholeFile(page).click();
  await expect(file(page)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toBeVisible();
});

test("the lines being read stay in place when the file is scrolled past its header", async ({ page, mex }) => {
  await page.setViewportSize({ width: 1400, height: 400 });
  await page.goto(`${mex.url}code`);
  await expect(hunks(page).first()).toBeVisible();
  const line = file(page).locator('tr.line[data-line-key="new:30"]');
  await line.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 200));
  const top = (await line.boundingBox())!.y;
  await wholeFile(page).click();
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toBeAttached();
  await expect.poll(async () => Math.abs((await line.boundingBox())!.y - top)).toBeLessThan(2);
  await changesOnly(page).click();
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toHaveCount(0);
  await expect.poll(async () => Math.abs((await line.boundingBox())!.y - top)).toBeLessThan(2);
});

test("a failed expand says so in the row that was clicked, and only there", async ({ page, mex }) => {
  await page.route("**/api/reviews/*/source*", (route) => route.fulfill({ status: 500, json: { error: "boom" } }));
  await page.goto(`${mex.url}code`);
  // The hunk's header row and the trailing row below it, which expands down to the end of the file.
  await expect(hunks(page)).toHaveCount(2);
  await hunks(page).last().getByTitle(/^Expand (down|all)$/).click();

  await expect(hunks(page).last()).toContainText("Cannot expand: boom");
  await expect(file(page).getByText("Cannot expand: boom")).toHaveCount(1);
  await expect(file(page).locator(".diff-note")).toHaveCount(0);
});
