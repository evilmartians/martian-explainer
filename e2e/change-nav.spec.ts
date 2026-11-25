import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// j and k go through every change of the diff. The fixture's live round has
// one change in src/api/orders.ts and, below it, two in src/ui/OrderRow.tsx.
// A file marked as viewed is collapsed; going into it opens it again.

const ORDERS = "src/api/orders.ts";
const ROW = "src/ui/OrderRow.tsx";

const file = (page: Page, path: string) => page.locator(`section.diff[data-path="${path}"]`);
const viewed = (page: Page, path: string) => file(page, path).getByRole("checkbox", { name: "Viewed", exact: true });
/** The file of the change j or k has moved to. */
const current = (page: Page) => page.locator("section.diff:has(tr.chg-focus)");

/** Marks a file as viewed and leaves its checkbox: keys typed into a field are not shortcuts. */
async function markViewed(page: Page, path: string) {
  await viewed(page, path).check();
  await viewed(page, path).blur();
  await expect(file(page, path)).toHaveClass(/\bcollapsed\b/);
}

test("k at the first change and j at the last one say so", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(page.locator(".toast")).toHaveText("First change");
  for (let i = 0; i < 6; i++) await page.keyboard.press("j"); // more than the fixture has changes
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");
});

test("k goes into a collapsed file above and opens it", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await markViewed(page, ORDERS);
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);

  await page.keyboard.press("k");
  await expect(file(page, ORDERS)).not.toHaveClass(/\bcollapsed\b/);
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
  await expect(file(page, ORDERS).locator("tr.chg-focus").first()).toBeInViewport();
  // Opened to be read again, not taken back: the file is still viewed.
  await expect(viewed(page, ORDERS)).toBeChecked();
  await expect(page.locator(".toast")).toHaveCount(0);

  await page.keyboard.press("k");
  await expect(page.locator(".toast")).toHaveText("First change");
});

test("j goes into a collapsed file below and opens it", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await markViewed(page, ROW);
  // The file just collapsed is where the reader is: nothing is below it, the changes of the other file are above.
  await page.keyboard.press("j");
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");
  await page.keyboard.press("k");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);

  await page.keyboard.press("j");
  await expect(file(page, ROW)).not.toHaveClass(/\bcollapsed\b/);
  await expect(current(page)).toHaveAttribute("data-path", ROW);
  await expect(file(page, ROW).locator('tr.chg-focus[data-line-key="old:6"]')).toBeInViewport();
});

test("with every file collapsed, k opens the file above and leaves the other closed", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await markViewed(page, ROW);
  await markViewed(page, ORDERS); // the reader is taken to the next file, the collapsed one below
  await page.keyboard.press("Escape"); // the celebration of the last file viewed
  await page.keyboard.press("k");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);
});
