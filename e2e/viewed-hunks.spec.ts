import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// A hunk is marked as viewed where it is read: in a snippet of the review
// or on the Code page. The live round changes lines 6-7 and line 13 of
// src/ui/OrderRow.tsx in one hunk; one aspect embeds only line 13 of it,
// another only lines 6-7.

const FILE = "src/ui/OrderRow.tsx";

const file = (page: Page) => page.locator(`section.diff[data-path="${FILE}"]`);
// The file header and every hunk header have a "Viewed" checkbox: told apart by where they are.
const hunkViewed = (page: Page) => file(page).first().locator("tr.hunk").getByRole("checkbox", { name: "Viewed", exact: true });
const fileViewed = (page: Page, path = FILE) => page.locator(`section.diff[data-path="${path}"] .diff-actions`).getByRole("checkbox", { name: "Viewed", exact: true });
/** Does `action` (a tick) and waits until the server has saved it, so a navigation right after does not cut it off. */
async function saved(page: Page, action: () => Promise<unknown>) {
  const done = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname.includes("/viewed"));
  await action();
  await done;
}

const line = (page: Page, key: string) => file(page).first().locator(`tr.line[data-line-key="${key}"]`);

test("a hunk viewed in a snippet is marked on the Code page, and the other way round", async ({ page, mex }) => {
  await page.goto(`${mex.url}aspects/03-changes-nobody-asked-for`);
  await expect(hunkViewed(page)).not.toBeChecked();
  await saved(page, () => hunkViewed(page).check());
  await expect(line(page, "new:13")).toHaveClass(/\bviewed\b/);

  // The Code page shows the whole hunk: the part read in the snippet is marked, the hunk stays open.
  await page.goto(`${mex.url}code`);
  await expect(line(page, "new:13")).toHaveClass(/\bviewed\b/);
  await expect(line(page, "old:12")).toHaveClass(/\bviewed\b/);
  await expect(line(page, "new:6")).not.toHaveClass(/\bviewed\b/);
  await expect(line(page, "new:12")).not.toHaveClass(/\bviewed\b/); // an unchanged line
  await expect(hunkViewed(page)).not.toBeChecked();
  await expect(hunkViewed(page)).toHaveJSProperty("indeterminate", true);

  // Every hunk of the file is viewed with that, so the file is, and stays open where it is being read.
  await saved(page, () => hunkViewed(page).check());
  await expect(fileViewed(page)).toBeChecked();
  await expect(file(page)).not.toHaveClass(/\bcollapsed\b/);

  // The snippet of the rest of the hunk is viewed now, after a reload as well.
  await page.goto(`${mex.url}aspects/04-what-needs-another-look`);
  await expect(hunkViewed(page)).toBeChecked();
  await expect(line(page, "new:6")).toHaveClass(/\bviewed\b/);

  await saved(page, () => hunkViewed(page).uncheck());
  await expect(line(page, "new:6")).not.toHaveClass(/\bviewed\b/);
  await page.goto(`${mex.url}code?mode=split`);
  await expect(hunkViewed(page)).toHaveJSProperty("indeterminate", true);
  await expect(file(page).locator("tr.line.viewed")).toHaveCount(1); // lines 12 -> 13, side by side
});

test("a file with every hunk viewed counts as viewed", async ({ page, mex }) => {

  // Both changes of the file are read in snippets, on two pages of the review.
  await page.goto(`${mex.url}aspects/03-changes-nobody-asked-for`);
  await saved(page, () => hunkViewed(page).check());
  await page.goto(`${mex.url}aspects/04-what-needs-another-look`);
  await saved(page, () => hunkViewed(page).check());
  await expect(line(page, "new:6")).toHaveClass(/\bviewed\b/);

  // On the Code page the file is viewed: counted, ticked in the tree, collapsed.
  await page.goto(`${mex.url}code`);
  await expect(fileViewed(page)).toBeChecked();
  await expect(page.getByText("1 / 2 viewed").first()).toBeVisible();
  await expect(page.locator(".tree-file.viewed")).toHaveCount(1);
  await expect(file(page)).toHaveClass(/\bcollapsed\b/);
  await expect(page.locator(".celebration")).toHaveCount(0);

  // Not viewed after all: the file opens with nothing marked in it, so "Viewed" stays off.
  await saved(page, () => fileViewed(page).uncheck());
  await expect(fileViewed(page)).not.toBeChecked();
  await expect(page.getByText("0 / 2 viewed").first()).toBeVisible();
  await expect(hunkViewed(page)).not.toBeChecked();
  await expect(file(page).locator("tr.line.viewed")).toHaveCount(0);
  await page.reload();
  await expect(fileViewed(page)).not.toBeChecked();
  await expect(file(page).locator("tr.line.viewed")).toHaveCount(0);

  // The last file becoming viewed through its last hunk is counted, without the celebration of the last "Viewed".
  await saved(page, () => fileViewed(page, "src/api/orders.ts").check());
  await saved(page, () => hunkViewed(page).click());
  await expect(page.getByText("2 / 2 viewed").first()).toBeVisible();
  await expect(page.locator(".celebration")).toHaveCount(0);
});

test("a tick taken back at once stays taken back", async ({ page, mex }) => {
  // The answer to the first request comes after the second one was sent.
  let first = true;
  await page.route("**/api/reviews/*/viewed/lines", async (route) => {
    const slow = first;
    first = false;
    const response = await route.fetch();
    if (slow) await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fulfill({ response });
  });
  await page.goto(`${mex.url}aspects/03-changes-nobody-asked-for`);
  await hunkViewed(page).check();
  await hunkViewed(page).uncheck();
  await page.waitForTimeout(800);
  await expect(hunkViewed(page)).not.toBeChecked();
  await expect(line(page, "new:13")).not.toHaveClass(/\bviewed\b/);
});

test("marks made after switching rounds are kept under the files of the round shown", async ({ page, mex }) => {
  // Round 01 has five files, the live round two of them with other changes: the page reuses what it has of them.
  await page.goto(`${mex.url}code?round=01`);
  await expect(page.locator("section.diff")).toHaveCount(5);
  await page.locator(".round-picker").selectOption("02");
  await expect(page.locator("section.diff")).toHaveCount(2);

  await saved(page, () => hunkViewed(page).click());
  await saved(page, () => fileViewed(page, "src/api/orders.ts").check());
  await expect(page.getByText("2 / 2 viewed").first()).toBeVisible();

  await page.reload();
  await expect(page.getByText("2 / 2 viewed").first()).toBeVisible();
});
