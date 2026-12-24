import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The Code page shows the hunks and the lines around them, or every line of
// each file. The fixture's live round changes lines 20-33 of the 35-line
// src/api/orders.ts; the full file comes from the round's source/ snapshot.

const FILE = "src/api/orders.ts";

const file = (page: Page) => page.locator(`section.diff[data-path="${FILE}"]`);
const lines = (page: Page) => file(page).locator("tr.line");
const hunks = (page: Page) => file(page).locator("tr.hunk");

test("Whole file shows every line of the file, Changes goes back to the hunks", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(hunks(page).first()).toBeVisible();
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toHaveCount(0);

  await page.getByRole("button", { name: "Whole file" }).click();
  await expect(page).toHaveURL(/[?&]context=file/);
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toBeVisible();
  await expect(file(page).locator('tr.line[data-line-key="new:35"]')).toBeVisible();
  await expect(hunks(page)).toHaveCount(0);
  const whole = await lines(page).count();

  await page.getByRole("button", { name: "Changes" }).click();
  await expect(page).not.toHaveURL(/context=file/);
  await expect(hunks(page).first()).toBeVisible();
  expect(await lines(page).count()).toBeLessThan(whole);
});

test("f switches between the changes and whole files", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(hunks(page).first()).toBeVisible();
  await page.keyboard.press("f");
  await expect(file(page).locator('tr.line[data-line-key="new:1"]')).toBeVisible();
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
  await page.goto(`${mex.url}code?context=file`);
  await expect(hunks(page).first()).toBeVisible();
  await expect(file(page).locator(".diff-note")).toContainText("the full file is not available");

  await page.getByRole("button", { name: "Changes" }).click();
  await expect(file(page).locator(".diff-note")).toHaveCount(0);
});

test("a failed load of the whole file says so", async ({ page, mex }) => {
  await page.route("**/api/reviews/*/source*", (route) => route.fulfill({ status: 500, json: { error: "boom" } }));
  await page.goto(`${mex.url}code?context=file`);
  const error = file(page).getByText("Cannot show the whole file: boom");
  await expect(error).toHaveCount(1);
  await expect(error).toBeVisible();
  await expect(hunks(page).first()).not.toContainText("Cannot");

  await page.getByRole("button", { name: "Changes" }).click();
  await expect(error).toHaveCount(0);
});

test("a deleted file shows no note in Whole file", async ({ page, mex }) => {
  await page.goto(`${mex.url}code?context=file&diff=full`);
  const deleted = page.locator('section.diff[data-path="src/ui/legacy.css"]');
  await expect(deleted.locator("tr.line").first()).toBeVisible();
  await expect(deleted.locator(".diff-note")).toHaveCount(0);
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
