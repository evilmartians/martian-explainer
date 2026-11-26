import type { Page } from "@playwright/test";
import { expect, test, type Mex } from "./fixtures.ts";
import type { Anchor } from "../src/core/types.ts";

// j and k go through every change of the diff, ] and [ through every comment
// thread. The fixture's live round has one change in src/api/orders.ts and,
// below it, two in src/ui/OrderRow.tsx, and starts without threads.
// A file marked as viewed is collapsed; going into it opens it again.

const ORDERS = "src/api/orders.ts";
const ROW = "src/ui/OrderRow.tsx";

const file = (page: Page, path: string) => page.locator(`section.diff[data-path="${path}"]`);
const viewed = (page: Page, path: string) => file(page, path).getByRole("checkbox", { name: "Viewed", exact: true });
/** The file of the change j or k has moved to. */
const current = (page: Page) => page.locator("section.diff:has(tr.chg-focus)");

async function comment(mex: Mex, anchor: Anchor, text: string) {
  const res = await fetch(`${mex.url}api/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ anchor, text }) });
  expect(res.ok).toBe(true);
}

async function collapse(page: Page, path: string) {
  await file(page, path).locator(".diff-header").click();
  await expect(file(page, path)).toHaveClass(/\bcollapsed\b/);
}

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

test("a file the reader has just closed is behind them: j goes on, k goes back into it", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await markViewed(page, ROW); // the last file: the reader stays at it
  await page.keyboard.press("j");
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);

  await page.keyboard.press("k");
  await expect(file(page, ROW)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page, ROW).locator('tr.chg-focus[data-line-key="old:12"]')).toBeInViewport();
});

test("j goes into a collapsed file the reader has moved to with n", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await collapse(page, ROW);
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  await page.keyboard.press("j");
  await expect(file(page, ROW)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page, ROW).locator('tr.chg-focus[data-line-key="old:6"]')).toBeInViewport();
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("j goes into a collapsed file the reader was taken to after marking the one above as viewed", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await collapse(page, ROW);
  await markViewed(page, ORDERS);
  await expect(page.locator(".change-pos")).toHaveText("change 1 of 3");
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);
  await expect(page.locator(".change-pos")).toHaveText("change 2 of 3");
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

test("] and [ go into collapsed files that hold threads and open them", async ({ page, mex }) => {
  await comment(mex, { kind: "file", file: ORDERS }, "Who else calls this?");
  await comment(mex, { kind: "line", file: ROW, side: "new", line: 13 }, "Why two digits?");
  await page.goto(`${mex.url}code`);
  await collapse(page, ORDERS);
  await collapse(page, ROW);

  await page.keyboard.press("]");
  await expect(file(page, ORDERS).locator(".file-threads")).toContainText("Who else calls this?");
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);

  await page.keyboard.press("]");
  await expect(file(page, ROW).locator("tr.comment-row")).toBeInViewport();
  await expect(file(page, ROW).locator("tr.comment-row")).toContainText("Why two digits?");

  await page.keyboard.press("]");
  await expect(page.locator(".toast")).toHaveText("No more comments below");

  await collapse(page, ORDERS);
  await page.keyboard.press("[");
  await expect(file(page, ORDERS).locator(".file-threads")).toBeInViewport();
});

test("] leaves a collapsed file without threads closed", async ({ page, mex }) => {
  await comment(mex, { kind: "line", file: ROW, side: "new", line: 13 }, "Why two digits?");
  await page.goto(`${mex.url}code`);
  await collapse(page, ROW);
  await collapse(page, ORDERS);

  await page.keyboard.press("]");
  await expect(file(page, ROW).locator("tr.comment-row")).toBeInViewport();
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
});

test("] leaves a collapsed file closed when its only thread is on a line the file does not show", async ({ page, mex }) => {
  await comment(mex, { kind: "line", file: ROW, side: "new", line: 1 }, "An import far above the change");
  await page.goto(`${mex.url}code`);
  await collapse(page, ROW);
  await collapse(page, ORDERS);

  await page.keyboard.press("]");
  await expect(page.locator(".toast")).toHaveText("No more comments below");
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);
});

test("the toolbar counts the changes of collapsed files too", async ({ page, mex }) => {
  const position = page.locator(".change-pos");
  await page.goto(`${mex.url}code`);
  await expect(position).toHaveText("change – of 3");

  await markViewed(page, ORDERS); // one change, now above the reader
  await expect(position).toHaveText("change 1 of 3");
  await page.keyboard.press("j");
  await expect(position).toHaveText("change 2 of 3");

  await page.keyboard.press("k");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
  await expect(position).toHaveText("change 1 of 3");

  // The split view pairs deleted lines with added ones: the open files show as many changes.
  await page.getByRole("button", { name: "Split" }).click();
  await expect(page.locator("table.split, .split").first()).toBeVisible();
  await expect(position).toContainText("of 3");
  await expect(page.locator("tr.chg-start")).toHaveCount(3);
});

// The whole change of the round: five files with twelve changes, the generated
// package-lock.json collapsed and last on the page. In a low window the page scrolls, so where the
// reader is has to be told from the position of the page.

/** The file and the line of the change j or k has moved to. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const row = document.querySelector<HTMLElement>("tr.chg-focus");
    const key = row?.dataset.lineKey ?? row?.querySelector<HTMLElement>("[data-line-key]")?.dataset.lineKey;
    return row ? `${row.closest<HTMLElement>("section.diff")!.dataset.path} ${key}` : null;
  });

test("j and k walk every change of a long diff, through the collapsed file, there and back", async ({ page, mex }) => {
  await page.setViewportSize({ width: 1400, height: 500 });
  await page.goto(`${mex.url}code?diff=full`);
  await expect(page.locator(".change-pos")).toHaveText("change – of 12");

  const down: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("j");
    down.push((await focused(page))!);
  }
  expect(new Set(down).size).toBe(12);
  expect(down.filter((d) => d.startsWith("package-lock.json "))).toHaveLength(1);
  await expect(page.locator(".toast")).toHaveCount(0);
  await page.keyboard.press("j");
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");

  const up: string[] = [down.at(-1)!];
  for (let i = 0; i < 11; i++) {
    await page.keyboard.press("k");
    up.push((await focused(page))!);
  }
  expect(up.reverse()).toEqual(down);
  await page.keyboard.press("k");
  await expect(page.locator(".toast")).toHaveText("First change");
});

test("j goes into a collapsed file the reader has scrolled to", async ({ page, mex }) => {
  const lock = "package-lock.json";
  await page.setViewportSize({ width: 1400, height: 500 });
  await page.goto(`${mex.url}code?diff=full`);
  await expect(file(page, lock)).toHaveClass(/\bcollapsed\b/);
  // By hand, not by a key: the header of the collapsed file ends up right under the toolbar.
  await page.evaluate((path) => {
    const header = document.querySelector(`section.diff[data-path="${path}"]`)!;
    const toolbar = document.querySelector(".code-toolbar")!;
    window.scrollBy({ top: header.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom - 20 });
  }, lock);
  // The last file of the page: every other change is above, its own one is still ahead.
  await expect(page.locator(".change-pos")).toHaveText("change 11 of 12");

  await page.keyboard.press("j");
  await expect(file(page, lock)).not.toHaveClass(/\bcollapsed\b/);
  expect(await focused(page)).toMatch(/^package-lock\.json /);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("a change stays in sight while the file opened for it loads its other lines", async ({ page, mex }) => {
  await page.setViewportSize({ width: 1400, height: 500 });
  await page.goto(`${mex.url}code`);
  const saved = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname.startsWith("/api/viewed"));
  await markViewed(page, ORDERS);
  await saved;

  // Collapsed from the start, the file has not fetched its whole text yet: it does when j opens it.
  await page.goto(`${mex.url}code?context=file`);
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await page.keyboard.press("j");
  await expect(file(page, ORDERS).locator('tr.line[data-line-key="new:1"]')).toBeAttached();
  await expect(file(page, ORDERS).locator("tr.chg-focus").first()).toBeInViewport();

  // The next step goes on from it, not to the same change again.
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);
});
