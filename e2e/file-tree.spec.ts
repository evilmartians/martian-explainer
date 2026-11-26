import { expect, test } from "./fixtures.ts";

test("a click next to a file's checkbox in the tree ticks it and does not open the file", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  const row = page.locator(".tree-row.tree-file").last();
  const check = row.getByRole("checkbox");
  const box = (await check.boundingBox())!;
  await expect(row).not.toHaveClass(/\bcurrent\b/);

  // The click area is 4px around the box on every side: its top left corner, then its bottom right one.
  await page.mouse.click(box.x - 3, box.y - 3);
  await expect(check).toBeChecked();
  await page.mouse.click(box.x + box.width + 3, box.y + box.height + 3);
  await expect(check).not.toBeChecked();
  await expect(row).not.toHaveClass(/\bcurrent\b/);

  // The name still opens the file.
  await row.locator(".tree-name").click();
  await expect(row).toHaveClass(/\bcurrent\b/);
});
