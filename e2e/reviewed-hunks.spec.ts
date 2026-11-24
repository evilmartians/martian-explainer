import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// A hunk is marked as reviewed where it is read: in a snippet of the review
// or on the Code page. The live round changes lines 6-7 and line 13 of
// src/ui/OrderRow.tsx in one hunk; one aspect embeds only line 13 of it,
// another only lines 6-7.

const FILE = "src/ui/OrderRow.tsx";

const file = (page: Page) => page.locator(`section.diff[data-path="${FILE}"]`);
const reviewed = (page: Page) => file(page).first().getByRole("checkbox", { name: "Reviewed", exact: true });
const line = (page: Page, key: string) => file(page).first().locator(`tr.line[data-line-key="${key}"]`);

test("a hunk reviewed in a snippet is marked on the Code page, and the other way round", async ({ page, mex }) => {
  await page.goto(`${mex.url}aspects/03-changes-nobody-asked-for`);
  await expect(reviewed(page)).not.toBeChecked();
  await reviewed(page).check();
  await expect(line(page, "new:13")).toHaveClass(/\breviewed\b/);

  // The Code page shows the whole hunk: the part read in the snippet is marked, the hunk stays open.
  await page.goto(`${mex.url}code`);
  await expect(line(page, "new:13")).toHaveClass(/\breviewed\b/);
  await expect(line(page, "old:12")).toHaveClass(/\breviewed\b/);
  await expect(line(page, "new:6")).not.toHaveClass(/\breviewed\b/);
  await expect(line(page, "new:12")).not.toHaveClass(/\breviewed\b/); // an unchanged line
  await expect(reviewed(page)).not.toBeChecked();
  await expect(reviewed(page)).toHaveJSProperty("indeterminate", true);

  // The whole file is reviewed with that, so it collapses as a viewed one.
  await reviewed(page).click();
  await expect(file(page)).toHaveClass(/\bcollapsed\b/);

  // The snippet of the rest of the hunk is reviewed now, after a reload as well.
  await page.goto(`${mex.url}aspects/04-what-needs-another-look`);
  await expect(reviewed(page)).toBeChecked();
  await expect(line(page, "new:6")).toHaveClass(/\breviewed\b/);

  await reviewed(page).uncheck();
  await expect(line(page, "new:6")).not.toHaveClass(/\breviewed\b/);
  await page.goto(`${mex.url}code?mode=split`);
  await expect(reviewed(page)).toHaveJSProperty("indeterminate", true);
  await expect(file(page).locator("tr.line.reviewed")).toHaveCount(1); // lines 12 -> 13, side by side
});

test("a file with every hunk reviewed counts as viewed", async ({ page, mex }) => {
  const viewed = file(page).getByRole("checkbox", { name: "Viewed", exact: true });

  // Both changes of the file are read in snippets, on two pages of the review.
  await page.goto(`${mex.url}aspects/03-changes-nobody-asked-for`);
  await reviewed(page).check();
  await page.goto(`${mex.url}aspects/04-what-needs-another-look`);
  await reviewed(page).check();
  await expect(line(page, "new:6")).toHaveClass(/\breviewed\b/);

  // On the Code page the file is viewed: counted, ticked in the tree, collapsed.
  await page.goto(`${mex.url}code`);
  await expect(viewed).toBeChecked();
  await expect(page.getByText("1 / 2 viewed").first()).toBeVisible();
  await expect(page.locator(".tree-file.viewed")).toHaveCount(1);
  await expect(file(page)).toHaveClass(/\bcollapsed\b/);
  await expect(page.locator(".celebration")).toHaveCount(0);

  // Not viewed after all: the file opens with nothing marked in it, so "Viewed" stays off.
  await viewed.uncheck();
  await expect(viewed).not.toBeChecked();
  await expect(page.getByText("0 / 2 viewed").first()).toBeVisible();
  await expect(reviewed(page)).not.toBeChecked();
  await expect(file(page).locator("tr.line.reviewed")).toHaveCount(0);
  await page.reload();
  await expect(viewed).not.toBeChecked();
  await expect(file(page).locator("tr.line.reviewed")).toHaveCount(0);

  // The last hunk of the last file getting reviewed ends the review like the last "Viewed" does.
  await page.locator('section.diff[data-path="src/api/orders.ts"]').getByRole("checkbox", { name: "Viewed", exact: true }).check();
  await expect(page.locator(".celebration")).toHaveCount(0);
  await reviewed(page).click();
  await expect(page.getByText("2 / 2 viewed").first()).toBeVisible();
  await expect(page.locator(".celebration")).toBeVisible();
});
