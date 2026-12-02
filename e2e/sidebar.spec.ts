import { expect, test } from "./fixtures.ts";

// The file tree's toggle stays in one place whether the tree is shown or hidden, and
// stays clickable over the toolbar's start when it is hidden (Playwright's click
// fails on a covered element).

test("the tree's toggle stays in place, and the code lines up with it when the tree is hidden", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  const hide = page.getByRole("button", { name: "Hide the file tree" });
  await expect(hide).toBeVisible();
  const open = await hide.boundingBox();

  await hide.click();
  const show = page.getByRole("button", { name: "Show the file tree" });
  await expect(show).toBeVisible();
  await expect(page.locator(".file-sidebar .tree")).not.toBeInViewport();
  await expect.poll(async () => (await show.boundingBox())?.x).toBe(open!.x);
  expect((await show.boundingBox())!.y).toBe(open!.y);
  await expect.poll(async () => (await page.locator("section.diff").first().boundingBox())?.x).toBe(open!.x);

  await show.click();
  await expect(page.getByRole("button", { name: "Hide the file tree" })).toBeVisible();
  await expect(page.locator(".file-sidebar .tree")).toBeInViewport();
});
