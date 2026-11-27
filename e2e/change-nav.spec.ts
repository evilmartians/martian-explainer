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

/** Opens the Code page and waits for the diff: a key pressed before it is rendered has nothing to step through. */
async function openCode(page: Page, mex: Mex, query = "") {
  await page.goto(`${mex.url}code${query}`);
  await expect(page.locator("section.diff").first()).toBeVisible();
}

async function comment(mex: Mex, anchor: Anchor, text: string) {
  const res = await fetch(`${mex.url}api/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ anchor, text }) });
  expect(res.ok).toBe(true);
}

async function collapse(page: Page, path: string) {
  await file(page, path).locator(".diff-header").click();
  await expect(file(page, path)).toHaveClass(/\bcollapsed\b/);
}

/** Marks a file as viewed with the mouse; the checkbox keeps the focus, and the keys work all the same. */
async function markViewed(page: Page, path: string) {
  await viewed(page, path).check();
  await expect(file(page, path)).toHaveClass(/\bcollapsed\b/);
}

test("k at the first change and j at the last one say so", async ({ page, mex }) => {
  await openCode(page, mex);
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(page.locator(".toast")).toHaveText("First change");
  for (let i = 0; i < 6; i++) await page.keyboard.press("j"); // more than the fixture has changes
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");
});

test("k goes into a collapsed file above and opens it", async ({ page, mex }) => {
  await openCode(page, mex);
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
  await openCode(page, mex);
  await markViewed(page, ROW); // the last file: the reader stays at it
  await page.keyboard.press("j");
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);

  await page.keyboard.press("k");
  await expect(file(page, ROW)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page, ROW).locator('tr.chg-focus[data-line-key="old:12"]')).toBeInViewport();
});

test("j goes into a collapsed file the reader has moved to with n", async ({ page, mex }) => {
  await openCode(page, mex);
  await collapse(page, ROW);
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  await page.keyboard.press("j");
  await expect(file(page, ROW)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page, ROW).locator('tr.chg-focus[data-line-key="old:6"]')).toBeInViewport();
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("j goes into a collapsed file the reader was taken to after marking the one above as viewed", async ({ page, mex }) => {
  await openCode(page, mex);
  await collapse(page, ROW);
  await markViewed(page, ORDERS);
  await expect(page.locator(".change-pos")).toHaveText("change 1 of 3");
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);
  await expect(page.locator(".change-pos")).toHaveText("change 2 of 3");
});

test("with every file collapsed, k opens the file above and leaves the other closed", async ({ page, mex }) => {
  await openCode(page, mex);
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
  await openCode(page, mex);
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
  await openCode(page, mex);
  await collapse(page, ROW);
  await collapse(page, ORDERS);

  await page.keyboard.press("]");
  await expect(file(page, ROW).locator("tr.comment-row")).toBeInViewport();
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
});

test("] leaves a collapsed file closed when its only thread is on a line the file does not show", async ({ page, mex }) => {
  await comment(mex, { kind: "line", file: ROW, side: "new", line: 1 }, "An import far above the change");
  await openCode(page, mex);
  await collapse(page, ROW);
  await collapse(page, ORDERS);

  await page.keyboard.press("]");
  await expect(page.locator(".toast")).toHaveText("No more comments below");
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);
});

test("the toolbar counts the changes of collapsed files too", async ({ page, mex }) => {
  const position = page.locator(".change-pos");
  await openCode(page, mex);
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
  await openCode(page, mex, "?diff=full");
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
  await openCode(page, mex, "?diff=full");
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
  await openCode(page, mex);
  const saved = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname.startsWith("/api/viewed"));
  await markViewed(page, ORDERS);
  await saved;

  // Collapsed from the start, the file has not fetched its whole text yet: it does when j opens it.
  await openCode(page, mex, "?context=file");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await page.keyboard.press("j");
  await expect(file(page, ORDERS).locator('tr.line[data-line-key="new:1"]')).toBeAttached();
  await expect(file(page, ORDERS).locator("tr.chg-focus").first()).toBeInViewport();

  // The next step goes on from it, not to the same change again.
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);
});

test("the counter follows every step, from the first one", async ({ page, mex }) => {
  const position = page.locator(".change-pos");
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex, "?diff=full");
  for (let i = 1; i <= 12; i++) {
    await page.keyboard.press("j");
    await expect(position).toHaveText(`change ${i} of 12`);
  }
  for (let i = 11; i >= 1; i--) {
    await page.keyboard.press("k");
    await expect(position).toHaveText(`change ${i} of 12`);
  }
});

test("closing the file the reader is in leaves them at its end; closing another one does not move them", async ({ page, mex }) => {
  const position = page.locator(".change-pos");
  await openCode(page, mex);
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);

  // Another file, below: the reader is still at change 1, and the file is on the way of j like any collapsed one.
  await collapse(page, ROW);
  await expect(position).toHaveText("change 1 of 3");
  await page.keyboard.press("j");
  await expect(file(page, ROW)).not.toHaveClass(/\bcollapsed\b/);
  await expect(position).toHaveText("change 2 of 3");

  // The file they are in: its changes are behind them.
  await collapse(page, ROW);
  await expect(position).toHaveText("change 3 of 3");
  await page.keyboard.press("j");
  await expect(page.locator(".toast")).toHaveText("Last change. u jumps to the next unviewed file");
  await expect(file(page, ROW)).toHaveClass(/\bcollapsed\b/);
  await page.keyboard.press("k");
  await expect(file(page, ROW).locator('tr.chg-focus[data-line-key="old:12"]')).toBeInViewport();
});

test("x closes the file the reader is in: j goes on below it", async ({ page, mex }) => {
  await openCode(page, mex);
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
});

test("a file the reader closed and then scrolled back to is ahead of them again", async ({ page, mex }) => {
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex, "?diff=full");
  for (let i = 0; i < 3; i++) await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
  await page.keyboard.press("x");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await expect(page.locator(".change-pos")).toHaveText("change 6 of 12");

  // Scrolled by hand: the collapsed header comes down below the toolbar, into sight.
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, -60);
  await expect(page.locator(".change-pos")).toHaveText("change 1 of 12");
  await page.keyboard.press("j");
  await expect(file(page, ORDERS)).not.toHaveClass(/\bcollapsed\b/);
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
});

test("] takes the highlight off the change the reader left", async ({ page, mex }) => {
  await comment(mex, { kind: "line", file: ROW, side: "new", line: 13 }, "Why two digits?");
  await openCode(page, mex);
  await page.keyboard.press("j");
  await expect(page.locator("tr.chg-focus").first()).toBeVisible();
  await page.keyboard.press("]");
  await expect(file(page, ROW).locator("tr.comment-row")).toBeInViewport();
  await expect(page.locator("tr.chg-focus")).toHaveCount(0);
});

// The whole-file view: a file collapsed since the page was loaded fetches its
// other lines when a step opens it, here after a delay.

/** Marks orders.ts as viewed and loads the whole-file view with its source held back for `ms`. */
async function wholeFileWithSlowSource(page: Page, mex: Mex, ms: number) {
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex);
  const saved = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname.startsWith("/api/viewed"));
  await markViewed(page, ORDERS);
  await saved;
  await page.route("**/api/source?*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("path") === ORDERS) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
  await openCode(page, mex, "?context=file");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
}

test("a second step made while a file is loading keeps its own target in sight", async ({ page, mex }) => {
  await wholeFileWithSlowSource(page, mex, 600);
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ROW);
  await expect(file(page, ORDERS).locator('tr.line[data-line-key="new:1"]')).toBeAttached();
  await expect(file(page, ROW).locator("tr.chg-focus").first()).toBeInViewport();
});

test("] waits for a thread on a line the opened file has yet to load", async ({ page, mex }) => {
  await comment(mex, { kind: "line", file: ORDERS, side: "new", line: 12 }, "Is this type exported?");
  await wholeFileWithSlowSource(page, mex, 300);
  await page.keyboard.press("]");
  await expect(file(page, ORDERS)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page, ORDERS).locator("tr.comment-row")).toBeInViewport();
  await page.keyboard.press("]");
  await expect(page.locator(".toast")).toHaveText("No more comments below");
});

test("k goes into a file that is still loading and keeps its last change in sight", async ({ page, mex }) => {
  await wholeFileWithSlowSource(page, mex, 400);
  await page.keyboard.press("n");
  await page.keyboard.press("n"); // at the file below
  await page.keyboard.press("k");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
  await expect(file(page, ORDERS).locator('tr.line[data-line-key="new:1"]')).toBeAttached();
  await expect(file(page, ORDERS).locator("tr.chg-focus").first()).toBeInViewport();
});

// Where the reader is once they scroll by hand.

test("a scroll made without a wheel or a key is not taken back", async ({ page, mex }) => {
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex, "?diff=full");
  await page.keyboard.press("j");
  // As a dragged scrollbar does it: the page moves, and the rows coming into sight change its height.
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(900);
});

test("a slight scroll after the first step leaves the reader at that change", async ({ page, mex }) => {
  const position = page.locator(".change-pos");
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex, "?diff=full");
  await page.keyboard.press("j");
  await expect(position).toHaveText("change 1 of 12");
  const first = await focused(page);

  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, 1);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.waitForTimeout(100); // the counter follows the scroll a frame later
  await expect(position).toHaveText("change 1 of 12");
  await page.keyboard.press("j");
  expect(await focused(page)).not.toBe(first);
  await expect(position).toHaveText("change 2 of 12");
});

test("a collapsed file above the thread the reader is at stays behind them after a scroll", async ({ page, mex }) => {
  await comment(mex, { kind: "file", file: ORDERS }, "Who else calls this?");
  await comment(mex, { kind: "file", file: ROW }, "Split this component?");
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex);
  await collapse(page, ORDERS);
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  await page.keyboard.press("]"); // the thread of the second file; the collapsed header is in sight above it
  await expect(file(page, ROW).locator(".file-threads")).toBeInViewport();
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, 1);
  await page.waitForTimeout(100);

  await page.keyboard.press("]");
  await expect(page.locator(".toast")).toHaveText("No more comments below");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await page.keyboard.press("[");
  await expect(file(page, ORDERS)).not.toHaveClass(/\bcollapsed\b/);
  await expect(file(page, ORDERS).locator(".file-threads")).toBeInViewport();
});

// Closing files in other ways than the header.

test("Viewed ticked in the file tree for the file the reader is in leaves them at its end", async ({ page, mex }) => {
  const position = page.locator(".change-pos");
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex, "?diff=full");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
  const before = await position.textContent();

  await page.locator(".file-sidebar").getByTitle(ORDERS, { exact: true }).getByRole("checkbox").check();
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await expect(position).not.toHaveText(before!);
  await page.keyboard.press("j");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await expect(current(page)).not.toHaveAttribute("data-path", ORDERS);
});

test("x on a page where nothing was read yet leaves the first file ahead", async ({ page, mex }) => {
  await openCode(page, mex);
  await page.keyboard.press("x");
  await expect(file(page, ORDERS)).toHaveClass(/\bcollapsed\b/);
  await expect(page.locator(".change-pos")).toHaveText("change – of 3");
  await page.keyboard.press("j");
  await expect(current(page)).toHaveAttribute("data-path", ORDERS);
});

test("n and p go through the files, closed ones too", async ({ page, mex }) => {
  await page.setViewportSize({ width: 1400, height: 500 });
  await openCode(page, mex, "?diff=full");
  const paths = await page.locator("section.diff").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.path!));
  const atTop = () =>
    page.evaluate(() => {
      const line = document.querySelector(".code-toolbar")!.getBoundingClientRect().bottom;
      const files = [...document.querySelectorAll<HTMLElement>("section.diff")];
      return files.find((f) => Math.abs(f.getBoundingClientRect().top - line) < 3)?.dataset.path;
    });
  await collapse(page, paths[1]);
  for (const path of paths.slice(0, 3)) {
    await page.keyboard.press("n");
    expect(await atTop()).toBe(path);
  }
  await expect(file(page, paths[1])).toHaveClass(/\bcollapsed\b/);
  await page.keyboard.press("p");
  expect(await atTop()).toBe(paths[1]);
  await page.keyboard.press("p");
  await page.keyboard.press("p");
  await expect(page.locator(".toast")).toHaveText("First file");
});

test("a key typed into the file filter is text, not a shortcut", async ({ page, mex }) => {
  await openCode(page, mex);
  await page.getByPlaceholder("Filter files").focus();
  await page.keyboard.press("j");
  await expect(page.getByPlaceholder("Filter files")).toHaveValue("j");
  await expect(page.locator("tr.chg-focus")).toHaveCount(0);
});
