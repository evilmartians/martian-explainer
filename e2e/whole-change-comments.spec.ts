import type { Page } from "@playwright/test";
import { expect, test, type Mex } from "./fixtures.ts";

// Comments in the "Whole change" view of an incremental round. The fixture's live round changes
// src/api/orders.ts from line 20 on; its whole change also has (keys are `data-line-key`s):
//
//   new:8             unchanged, and not in the diff of the follow-up
//   old:9 … old:10    deleted, numbered as in full.patch
//   new:24            added, and part of the round's own diff too
//
// and src/ui/legacy.css, a file the follow-up did not touch at all.

const FILE = "src/api/orders.ts";
const ONLY_WHOLE = "src/ui/legacy.css";

const file = (page: Page, path = FILE) => page.locator(`section.diff[data-path="${path}"]`);
const row = (page: Page, key: string) => file(page).locator(`tr.line[data-line-key="${key}"]`);
const below = (page: Page, key: string) => row(page, key).locator("xpath=following-sibling::tr[1]");
const composer = (page: Page) => page.locator(".line-composer");
const menu = (page: Page) => page.getByRole("button", { name: /^Conversations/ });

async function openWhole(page: Page, mex: Mex) {
  await page.goto(`${mex.url}code?diff=full`);
  await expect(row(page, "new:8")).toBeVisible();
}

async function commentOn(page: Page, key: string, text: string) {
  await row(page, key).locator("td.num").first().click();
  await composer(page).locator("textarea").fill(text);
  await composer(page).getByRole("button", { name: "Comment" }).click();
  await expect(composer(page)).toHaveCount(0);
}

test("a line the follow-up did not touch takes a comment in the whole change, and the thread leads back there", async ({ page, mex }) => {
  await openWhole(page, mex);
  await commentOn(page, "new:8", "Should this be optional?");
  await expect(below(page, "new:8")).toContainText("Should this be optional?");
  // The line is the same line of the file in both patches: nothing tells them apart.
  expect((await mex.threads()).map((t) => t.anchor)).toEqual([{ kind: "line", file: FILE, side: "new", line: 8 }]);

  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(page).not.toHaveURL(/diff=full/);
  await expect(row(page, "new:24")).toBeVisible();
  await expect(page.getByText("Should this be optional?")).toHaveCount(0);
  // Nor is it counted in the tree: this view has no such line on show.
  await expect(page.locator(".tree-threads")).toHaveCount(0);

  await menu(page).click();
  await page.locator(".threads-popup .threads-item").click();
  await expect(page).toHaveURL(/diff=full/);
  await expect(below(page, "new:8").locator(".thread")).toBeInViewport();

  // And again, after the reader has left that view.
  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(page).not.toHaveURL(/diff=full/);
  await menu(page).click();
  await page.locator(".threads-popup .threads-item").click();
  await expect(page).toHaveURL(/diff=full/);
  await expect(below(page, "new:8").locator(".thread")).toBeInViewport();
});

test("a link to a thread opens the view that has its line", async ({ page, mex }) => {
  await openWhole(page, mex);
  await commentOn(page, "new:8", "Should this be optional?");
  const [thread] = await mex.threads();

  await page.goto(`${mex.url}code#thread-${thread.id}`);
  await expect(page).toHaveURL(/diff=full/);
  await expect(below(page, "new:8").locator(".thread")).toBeInViewport();
  // The link took the reader there once: the view can be left.
  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(row(page, "new:24")).toBeVisible();
  await expect(page).not.toHaveURL(/diff=full/);
});

test("a deleted line of the whole change is marked as one, and shows only there", async ({ page, mex }) => {
  await openWhole(page, mex);
  await commentOn(page, "old:9", "Who else called this?");
  await expect(below(page, "old:9")).toContainText("Who else called this?");
  expect((await mex.threads()).map((t) => t.anchor)).toEqual([{ kind: "line", file: FILE, side: "old", line: 9, patch: "full" }]);
  const tree = page.locator(".tree-threads");
  await expect(tree).toHaveText(["1"]);

  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(row(page, "old:23")).toBeVisible();
  await expect(page.getByText("Who else called this?")).toHaveCount(0);
  await expect(tree).toHaveCount(0);
});

test("a comment on a line both views have shows in both", async ({ page, mex }) => {
  await openWhole(page, mex);
  await commentOn(page, "new:24", "Why a doc comment here?");
  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(page).not.toHaveURL(/diff=full/);
  await expect(below(page, "new:24")).toContainText("Why a doc comment here?");
});

test("a file only the whole change has takes a comment, and is found from the list and from a link", async ({ page, mex }) => {
  await openWhole(page, mex);
  await file(page, ONLY_WHOLE).getByRole("button", { name: "Comment on file" }).click();
  await file(page, ONLY_WHOLE).locator("textarea").fill("Is anything left that used these styles?");
  await file(page, ONLY_WHOLE).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(file(page, ONLY_WHOLE).locator(".file-threads .thread")).toContainText("Is anything left");

  await page.goto(`${mex.url}code`);
  await expect(row(page, "new:24")).toBeVisible();
  await expect(file(page, ONLY_WHOLE)).toHaveCount(0);
  await menu(page).click();
  const item = page.locator(".threads-popup .threads-item");
  await expect(item).toBeEnabled();
  await item.click();
  await expect(page).toHaveURL(/diff=full/);
  await expect(file(page, ONLY_WHOLE).locator(".file-threads .thread")).toBeInViewport();

  await page.goto(`${mex.url}code#file-src-ui-legacy-css`);
  await expect(page).toHaveURL(/diff=full/);
  await expect(file(page, ONLY_WHOLE)).toBeVisible();
  // The link brings the reader here once: the other view is still theirs to open.
  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(file(page, ONLY_WHOLE)).toHaveCount(0);
  await expect(row(page, "new:24")).toBeVisible();
  await expect(page).not.toHaveURL(/diff=full/);
});

test("a range over deleted lines of the whole change is marked as one, whatever its ends are", async ({ page, mex }) => {
  await openWhole(page, mex);
  await row(page, "new:8").locator("td.num").first().click();
  await row(page, "new:12").locator("td.num").first().click({ modifiers: ["Shift"] });
  await composer(page).locator("textarea").fill("Why was the signature changed?");
  await composer(page).getByRole("button", { name: "Comment" }).click();
  await expect(composer(page)).toHaveCount(0);
  expect((await mex.threads()).map((t) => t.anchor)).toEqual([{ kind: "line", file: FILE, side: "new", line: 12, startSide: "new", startLine: 8, patch: "full" }]);
});

test("a page opened in the whole change at a file only it has can be left for the round's own diff", async ({ page, mex }) => {
  await page.goto(`${mex.url}code?diff=full#file-src-ui-legacy-css`);
  await expect(file(page, ONLY_WHOLE)).toBeVisible();
  await page.getByRole("button", { name: /^Since round/ }).click();
  await expect(file(page, ONLY_WHOLE)).toHaveCount(0);
  await expect(row(page, "old:23")).toBeVisible();
  await expect(page).not.toHaveURL(/diff=full/);
});

test("a thread on a deleted line of the round's own diff, opened from the whole change, leads back to that diff", async ({ page, mex }) => {
  const anchor = { kind: "line", file: FILE, side: "old", line: 23 };
  const res = await fetch(`${mex.url}api/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ anchor, text: "Why was this dropped?" }) });
  expect(res.ok).toBe(true);
  await openWhole(page, mex);
  await expect(page.getByText("Why was this dropped?")).toHaveCount(0);
  await menu(page).click();
  await page.locator(".threads-popup .threads-item").click();
  await expect(page).not.toHaveURL(/diff=full/);
  await expect(below(page, "old:23").locator(".thread")).toBeInViewport();
});
