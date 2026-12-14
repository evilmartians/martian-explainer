import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { test as base, expect } from "@playwright/test";
import { ROOT, serveFixture, type Served } from "./serve.ts";

// Slices: the change is reviewed in full or by parts of it. "+" opens a dialog for a
// question, and the agent answers it with a slice: a page of its own, shown while it is
// written, and the part of the diff it is about. The agent that runs the review names
// the slices of a change with parts (`slices.json`). The agent here is
// e2e/fake-agent/claude, which takes a couple of seconds for a page.

const test = base.extend<{ mex: Served }>({
  mex: async ({}, use) => {
    const served = await serveFixture(path.join(ROOT, "fixtures/sample"), { agent: true });
    await use(served);
    await served.stop();
  },
});

const ID = "s01-how-is-an-order-cancelled";
const plus = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Ask a question" });
const ribbon = (page: import("@playwright/test").Page) => page.locator(".slice-ribbon");
/** The slices of the ribbon, without "Full". */
const tab = (page: import("@playwright/test").Page) => page.locator('.slice-ribbon a.slice-item[href*="/slices/"]');
const navTab = (page: import("@playwright/test").Page, name: string) => page.locator(".topbar-nav > *", { hasText: name });

test("a question asked with + gets a page, shown while it is written, with the code it refers to", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  // No slices yet: no ribbon, and "+" is in the top bar.
  await expect(page.locator(".topbar-nav a", { hasText: "Code" })).toBeVisible();
  await expect(ribbon(page)).toHaveCount(0);
  await plus(page).click();
  const dialog = page.getByRole("dialog", { name: "Ask a question" });
  await expect(dialog.getByRole("button", { name: "Ask" })).toBeDisabled();
  await dialog.getByRole("textbox").fill("How is an order cancelled?");
  await dialog.getByRole("textbox").press("Enter");

  // The page opens at once, as a slice in the ribbon, and says what the agent is doing.
  await expect(page).toHaveURL(new RegExp(`/slices/${ID}$`));
  await expect(dialog).toHaveCount(0);
  await expect(tab(page)).toHaveClass(/active/);
  await expect(tab(page).locator(".spinner")).toBeVisible();
  await expect(page.locator("h1")).toHaveText("How is an order cancelled?");
  await expect(page.locator(".slice-status")).toContainText("Reading src/api/orders.ts");
  // It is read while it is written: the first paragraph is there before the rest.
  await expect(page.locator(".aspect-text")).toContainText("An order is cancelled by");
  await expect(page.locator(".slice-status")).toContainText("writing this page");

  // Written: the agent's title, the question under it, the diff, the code as it is, a diagram.
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  await expect(page.locator(".slice-status")).toHaveCount(0);
  await expect(tab(page).locator(".slice-title")).toHaveText("Cancelling orders");
  await expect(tab(page).locator(".spinner")).toHaveCount(0);
  // The slice is the scope of the tabs: its page, and its part of the diff (one of the two files of the round).
  await expect(navTab(page, "Review")).toHaveClass(/active/);
  await expect(navTab(page, "Code").locator(".count")).toHaveText("1");
  await expect(navTab(page, "Decisions")).toHaveCount(0);
  // Nothing is viewed yet: no item has a check.
  await expect(ribbon(page).locator(".slice-done")).toHaveCount(0);
  await expect(plus(page)).toBeVisible();
  await expect(page.locator("h1")).toHaveText("Cancelling orders");
  await expect(page.locator(".slice-asked")).toHaveText("How is an order cancelled?");
  await expect(page.locator(".aspect-text section.diff.embedded")).toHaveAttribute("data-path", "src/api/orders.ts");
  const snippet = page.locator(".aspect-text .snippet");
  await expect(snippet.locator(".diff-header")).toContainText("src/ui/OrderRow.tsx");
  await expect(snippet.locator(".diff-header")).toContainText("lines 1–18");
  await expect(snippet.locator("tr.line")).toHaveCount(18);
  await expect(page.locator(".aspect-text .diagram svg")).toBeVisible();
  // A link to a section of the page stays on the page.
  await page.locator(".aspect-text a", { hasText: "the rest" }).click();
  await expect(page).toHaveURL(new RegExp(`/slices/${ID}#the-row$`));

  // The page is a file of the round: edited by hand, it changes in the browser.
  const file = path.join(mex.dir, "02", "slices", `${ID}.md`);
  expect(await readFile(file, "utf8")).toMatch(/^# Cancelling orders\n\n> How is an order cancelled\?\n\n@slice src\/api\/orders\.ts\n\nAn order is cancelled/);
  await writeFile(file, "# Edited\n\n> How is an order cancelled?\n\nBy hand.\n");
  await expect(page.locator("h1")).toHaveText("Edited");
  await expect(page.locator(".aspect-text")).toHaveText("By hand.");
  // Without `@slice` lines it is its text alone: the Code tab is there, and leads nowhere.
  await expect(page.locator(".topbar-nav .nav-disabled")).toHaveText("Code");
  await expect(ribbon(page).locator(".slice-done")).toHaveCount(0);
});

test("a slice has its part of the diff as a Code page of its own; Full brings the whole change back", async ({ page, mex }) => {
  await fetch(`${mex.url}api/slices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}slices/${ID}`);
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  await navTab(page, "Code").click();
  await expect(page).toHaveURL(new RegExp(`/slices/${ID}/code$`));
  await expect(navTab(page, "Code")).toHaveClass(/active/);
  await expect(page.locator("section.diff:not(.embedded)")).toHaveCount(1);
  await expect(page.locator("section.diff:not(.embedded)")).toHaveAttribute("data-path", "src/api/orders.ts");
  await expect(page.locator(".code-totals")).toContainText("1 files");
  // From the code of a slice to the code of the whole change, and back to the slice's.
  await ribbon(page).locator("a.slice-item", { hasText: "Full" }).click();
  await expect(page).toHaveURL(/\/code$/);
  await expect(page.locator("section.diff:not(.embedded)")).toHaveCount(2);
  await expect(navTab(page, "Decisions")).toBeVisible();
  await tab(page).click();
  await expect(page).toHaveURL(new RegExp(`/slices/${ID}/code$`));
  // A file viewed in the slice is viewed in the whole change.
  await page.locator("section.diff .diff-actions").getByRole("checkbox", { name: "Viewed", exact: true }).check();
  await expect(tab(page).locator(".slice-done")).toHaveCount(1);
  await expect(ribbon(page).locator("a.slice-item").first().locator(".slice-done")).toHaveCount(0);
});

test("the slices the agent named are written, and what they leave out of the change is Other", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(page.locator("section.diff:not(.embedded)")).toHaveCount(2);
  await expect(ribbon(page)).toHaveCount(0);
  // What `mex slices` writes. The row's slice holds only the first of the two changes of its file.
  const slices = [
    { id: "s01-the-api", title: "The API", question: "The server side.\n@slice src/api/orders.ts" },
    { id: "s02-the-row", title: "The row", question: "The button.\n@slice src/ui/OrderRow.tsx:6-7" },
  ];
  await writeFile(path.join(mex.dir, "02", "slices.json"), JSON.stringify({ slices }));
  await expect(tab(page).locator(".slice-title")).toHaveText(["The API", "The row", "Other"]);
  await expect(ribbon(page).locator(".slice-done")).toHaveCount(0);

  // The row's slice shows its change of the file and not the other one.
  await tab(page).nth(1).click();
  await expect(page).toHaveURL(/\/slices\/s02-the-row\/code$/);
  const row = page.locator('section.diff[data-path="src/ui/OrderRow.tsx"]');
  await expect(row.locator('tr.line[data-line-key="new:6"]')).toHaveClass(/\badd\b/);
  await expect(row.locator('tr.line[data-line-key="new:13"]')).toHaveCount(0);
  // The whole file is the file as it is: the change the slice leaves out is a change there, not an unchanged line.
  await page.keyboard.press("f");
  await expect(row.locator('tr.line[data-line-key="new:13"]')).toHaveClass(/\badd\b/);
  await expect(row.locator('tr.line[data-line-key="new:14"] td.num')).toHaveText(["13", "14"]);
  await page.keyboard.press("f");
  await expect(row.locator('tr.line[data-line-key="new:13"]')).toHaveCount(0);
  // "Viewed" on the file there marks what the slice shows of it: in the whole change the file is not viewed yet.
  const saved = page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname.startsWith("/api/viewed"));
  await row.locator(".diff-actions").getByRole("checkbox", { name: "Viewed", exact: true }).check();
  await saved;
  // The slice is read, the review is not: what is offered is the next slice with something left, not "Finish review".
  const card = page.locator(".celebration-card");
  await expect(card.locator(".celebration-title")).toHaveText("This slice is viewed");
  await expect(card).toContainText("2 files of the change are not viewed yet.");
  await expect(card.getByRole("button", { name: "Finish review" })).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Go to Other" })).toHaveAttribute("href", /\/slices\/other\/code$/);
  await card.getByRole("button", { name: "Keep reading" }).click();
  await expect(card).toHaveCount(0);
  // Only the row's slice is done: not the other slices, not the whole change.
  await expect(ribbon(page).locator(".slice-done")).toHaveCount(1);
  await expect(tab(page).nth(1).locator(".slice-done")).toHaveCount(1);
  await ribbon(page).locator("a.slice-item").first().click();
  await expect(row.locator('tr.line[data-line-key="new:6"]')).toHaveClass(/\bviewed\b/);
  await expect(row.locator('tr.line[data-line-key="new:13"]')).not.toHaveClass(/\bviewed\b/);

  // Other holds the rest of that file, and has a page that says so.
  await tab(page).nth(2).click();
  await expect(page).toHaveURL(/\/slices\/other\/code$/);
  await expect(row.locator('tr.line[data-line-key="new:13"]')).toHaveClass(/\badd\b/);
  await expect(row.locator('tr.line[data-line-key="new:6"]')).toHaveCount(0);
  // The last slice with something left: once it and the first one are viewed the whole change is, and the review can be finished.
  await row.locator(".diff-actions").getByRole("checkbox", { name: "Viewed", exact: true }).check();
  await expect(card.getByRole("link", { name: "Go to The API" })).toBeVisible();
  await card.getByRole("link", { name: "Go to The API" }).click();
  await expect(page).toHaveURL(/\/slices\/s01-the-api\/code$/);
  await expect(card).toHaveCount(0);
  await page.locator("section.diff .diff-actions").getByRole("checkbox", { name: "Viewed", exact: true }).check();
  await expect(card.locator(".celebration-title")).toHaveText("All 1 files viewed");
  await expect(card.getByRole("button", { name: "Finish review" })).toBeVisible();
  await card.getByRole("button", { name: "Keep reading" }).click();
  await tab(page).nth(2).click();
  await navTab(page, "Review").click();
  await expect(page.locator("h1")).toHaveText("Other");
  await expect(page.locator(".aspect-page")).toContainText("Changes not covered by the other slices");
  await expect(page.locator(".slice-files li")).toHaveText([/src\/ui\/OrderRow\.tsx/]);
  // A named slice has the title it was named with; what it was named with besides is for its writer, not shown.
  await tab(page).first().click();
  await expect(page.locator("h1")).toHaveText("The API");
  await expect(page.locator(".slice-asked")).toHaveCount(0);
  await expect(page.locator(".aspect-text")).toHaveText("About this part.");
});

test("mex slices names them through the server: after a slice that is being written, once, and reading one is left alone meanwhile", async ({ page, mex }) => {
  const post = (url: string, body: unknown) => fetch(`${mex.url}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // A slice the reviewer asked for is being written: it has no file yet, and the named ones are numbered after it.
  await post("api/slices", { question: "How is an order cancelled?" });
  const source = "# The row\nThe button.\n@slice src/ui/OrderRow.tsx:6-7\n# The rest of the row\nThe label.\n@slice src/ui/OrderRow.tsx:13\n";
  // The fixture's round is a follow-up one, which has no named slices; as a round of the whole change it has.
  const refused = await post("api/slices/named", { source });
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toMatch(/follow-up round/);
  const meta = path.join(mex.dir, "02", "review.json");
  await writeFile(meta, JSON.stringify({ ...JSON.parse(await readFile(meta, "utf8")), kind: "full", since: undefined }));
  const named = await post("api/slices/named", { source });
  expect((await named.json()).slices.map((s: { id: string }) => s.id)).toEqual(["s02-the-row", "s03-the-rest-of-the-row"]);
  const again = await post("api/slices/named", { source });
  expect(again.status).toBe(409);
  expect((await again.json()).error).toMatch(/named already/);

  // The first part of the file, opened from the tree (which puts the file in the address) and folded.
  await page.goto(`${mex.url}slices/s02-the-row/code`);
  const row = page.locator('section.diff[data-path="src/ui/OrderRow.tsx"]');
  await expect(row.locator('tr.line[data-line-key="new:6"]')).toBeVisible();
  await page.locator(".tree-row.tree-file .tree-name").click();
  await expect(page).toHaveURL(/#file-/);
  await row.locator(".diff-header").click();
  await expect(row).toHaveClass(/\bcollapsed\b/);
  // The asked slice gets its title, its part and its end meanwhile: the file here stays as it was left.
  await expect(tab(page).first().locator(".slice-title")).toHaveText("Cancelling orders");
  await expect(tab(page).first().locator(".spinner")).toHaveCount(0);
  await expect(row).toHaveClass(/\bcollapsed\b/);
  // What was folded in one slice is not folded in the next: there it is another part of the file.
  await tab(page).nth(2).click();
  await expect(page).toHaveURL(/\/slices\/s03-the-rest-of-the-row\/code/);
  await expect(row).not.toHaveClass(/\bcollapsed\b/);
  await expect(row.locator('tr.line[data-line-key="new:13"]')).toBeVisible();
});

test("a file name on a page opens the file in the other half of the page", async ({ page, mex }) => {
  await fetch(`${mex.url}api/slices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}slices/${ID}`);
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  const pane = page.locator(".file-pane");
  await expect(pane).toHaveCount(0);
  const textWidth = (await page.locator(".aspect-text").boundingBox())!.width;
  // Only the names of files that exist are links.
  await expect(page.locator(".prose a.file-link")).toHaveText(["src/api/orders.ts:28-30", "OrderRow.tsx"]);

  // A name in the text, with its lines: the file opens at them, and the lines the change added are marked.
  await page.locator(".prose a.file-link", { hasText: "orders.ts" }).click();
  await expect(page).toHaveURL(/file=src%2Fapi%2Forders\.ts&lines=28-30/);
  await expect(pane.locator(".diff-header")).toContainText("src/api/orders.ts");
  await expect(pane.locator(".diff-header")).toContainText("lines 28–30");
  await expect(pane.locator("tr.target")).toHaveCount(3);
  await expect(pane.locator('tr[data-line="28"]')).toHaveClass(/add/);
  await expect(pane.locator('tr[data-line="28"]')).toContainText("cancelOrder");
  await expect(pane.locator('tr[data-line="1"]')).not.toHaveClass(/add/);
  // The file is the side panel, where the comments were: the text is as wide as without it.
  const [text, file] = [await page.locator(".aspect-text").boundingBox(), await pane.boundingBox()];
  expect(file!.x).toBeGreaterThan(text!.x + text!.width);
  expect(text!.width).toBe(textWidth);

  // A short name, the header of a snippet and the header of a diff open their files too.
  await page.locator(".prose a.file-link", { hasText: "OrderRow.tsx" }).click();
  await expect(pane.locator(".diff-header")).toContainText("src/ui/OrderRow.tsx");
  await expect(pane.locator("tr.target")).toHaveCount(0);
  await page.locator("section.diff.embedded .diff-path").click();
  await expect(pane.locator(".diff-header")).toContainText("src/api/orders.ts");
  await page.locator(".snippet a.file-link").click();
  await expect(pane.locator(".diff-header")).toContainText("src/ui/OrderRow.tsx");
  await expect(pane.locator("tr.target")).toHaveCount(18);

  // Closing gives the half back to the comments; Back opens the file again.
  await pane.getByRole("button", { name: "Close the file" }).click();
  await expect(pane).toHaveCount(0);
  // The margin has its column back (empty: nothing was commented on).
  await expect(page.locator(".margin")).not.toHaveCSS("display", "none");
  await page.goBack();
  await expect(pane.locator(".diff-header")).toContainText("src/ui/OrderRow.tsx");
});

test("in a narrow window the text and the file are stacked, one of them folded to its bar", async ({ page, mex }) => {
  await fetch(`${mex.url}api/slices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(`${mex.url}slices/${ID}`);
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  const pane = page.locator(".file-pane");
  const textBar = page.getByRole("button", { name: "Cancelling orders" });
  await expect(textBar).toHaveCount(0);

  // A file opens over the text, which is folded to a bar with its title.
  await page.locator(".prose a.file-link", { hasText: "OrderRow.tsx" }).scrollIntoViewIfNeeded();
  const readAt = await page.evaluate(() => (window.scrollBy(0, 150), window.scrollY));
  expect(readAt).toBeGreaterThan(100);
  await page.locator(".prose a.file-link", { hasText: "OrderRow.tsx" }).click();
  await expect(page.locator(".aspect-text")).toBeHidden();
  // Unfolded, the text is where it was read.
  await textBar.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(readAt);
  await page.locator(".prose a.file-link", { hasText: "orders.ts" }).click();
  await expect(pane.locator('tr[data-line="28"]')).toBeInViewport();
  await expect(page.locator(".aspect-text")).toBeHidden();
  await expect(textBar).toBeVisible();

  // The bar unfolds the text; the file is then its header at the bottom of the window.
  await textBar.click();
  await expect(page.locator(".aspect-text")).toBeVisible();
  await expect(textBar).toBeHidden();
  await expect(pane.locator(".file-pane-body")).toBeHidden();
  await expect(pane.locator(".diff-header")).toBeInViewport();
  await expect(pane.locator(".diff-header")).toContainText("src/api/orders.ts");

  // The header unfolds the file again, and so does the same name in the text.
  await pane.getByRole("button", { name: "Show the file" }).click();
  await expect(pane.locator('tr[data-line="28"]')).toBeInViewport();
  await expect(page.locator(".aspect-text")).toBeHidden();
  await textBar.click();
  await page.locator(".prose a.file-link", { hasText: "orders.ts" }).click();
  await expect(pane.locator('tr[data-line="28"]')).toBeInViewport();

  // Closed, the text is back; in a wide window both are in sight at once.
  await pane.getByRole("button", { name: "Close the file" }).click();
  await expect(page.locator(".aspect-text")).toBeVisible();
  await page.goBack();
  await page.setViewportSize({ width: 1500, height: 700 });
  await expect(page.locator(".aspect-text")).toBeVisible();
  await expect(pane.locator('tr[data-line="28"]')).toBeVisible();
  await expect(textBar).toBeHidden();
});

test("commenting on the text closes the open file, so the comment is in sight", async ({ page, mex }) => {
  await fetch(`${mex.url}api/slices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}slices/${ID}?file=src/api/orders.ts`);
  await expect(page.locator(".file-pane")).toBeVisible();
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  await page.locator(".aspect-text p", { hasText: "That is all." }).selectText();
  await page.mouse.up();
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.locator(".file-pane")).toHaveCount(0);
  await expect(page.locator(".margin-card textarea")).toBeVisible();
  // A file opened while the comment is being written stays open.
  await page.locator(".prose a.file-link", { hasText: "orders.ts" }).click();
  await expect(page.locator(".file-pane .diff-header")).toContainText("src/api/orders.ts");
  await page.locator(".file-pane").getByRole("button", { name: "Close the file" }).click();
  await page.locator(".margin-card textarea").fill("Is it?");
  await page.locator(".margin-card textarea").press("ControlOrMeta+Enter");
  await expect(page.locator(".margin-card")).toContainText("Is it?");

  // Asking the agent about a passage starts a thread with no box: the file gives way to it as well.
  await page.goto(`${mex.url}slices/${ID}?file=src/api/orders.ts`);
  await expect(page.locator(".file-pane")).toBeVisible();
  await page.locator(".aspect-text p", { hasText: "That is all." }).selectText();
  await page.mouse.up();
  await page.getByRole("button", { name: "Explain", exact: true }).click();
  await expect(page.locator(".file-pane")).toHaveCount(0);
  await expect(page.locator(".margin-card", { hasText: "Explain this, or tell me more about it." })).toBeVisible();

  // A thread asked for from the list while a file is open is shown too.
  await page.goto(`${mex.url}slices/${ID}?file=src/api/orders.ts`);
  await expect(page.locator(".file-pane")).toBeVisible();
  await page.getByRole("button", { name: /^Conversations/ }).click();
  await page.locator(".threads-popup .threads-item").first().click();
  await expect(page.locator(".file-pane")).toHaveCount(0);
  await expect(page.locator('[data-thread-id="1"]')).toBeInViewport();
});

test("the text of a page is discussed like the review's, and the thread leads back to it", async ({ page, mex }) => {
  await fetch(`${mex.url}api/slices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}slices/${ID}`);
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  const res = await fetch(`${mex.url}api/threads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anchor: { kind: "text", aspect: ID, quote: "That is all." }, text: "Is it?" }),
  });
  expect(res.ok).toBe(true);
  await expect(page.locator(".margin-card")).toContainText("Is it?");

  await page.goto(`${mex.url}code`);
  await page.getByRole("button", { name: /^Conversations/ }).click();
  await expect(page.locator(".threads-popup .threads-group-title")).toHaveText(["Cancelling orders"]);
  await page.locator(".threads-popup .threads-item").click();
  await expect(page).toHaveURL(new RegExp(`/slices/${ID}$`));
  await expect(page.locator('[data-thread-id="1"]')).toBeInViewport();
});

test("a page the agent could not write says why and can be asked for again", async ({ page, mex }) => {
  await page.goto(mex.url);
  await plus(page).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Will this fail?");
  await page.getByRole("dialog").getByRole("button", { name: "Ask" }).click();
  await expect(page.locator(".slice-status")).toContainText("could not write this page");
  await expect(page.locator(".slice-status")).toContainText("out of tokens");
  await expect(tab(page).locator(".slice-title")).toHaveClass(/failed/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".slice-status")).toContainText("out of tokens");
});

test("without an agent to write the pages, and once the review is finished, there is nothing to ask with", async ({ page }) => {
  const plain = await serveFixture(path.join(ROOT, "fixtures/sample"));
  try {
    await page.goto(plain.url);
    await expect(page.locator(".topbar-nav a", { hasText: "Code" })).toBeVisible();
    await expect(plus(page)).toHaveCount(0);
  } finally {
    await plain.stop();
  }
});

test("a past round and a finished review take no questions", async ({ page, mex }) => {
  await page.goto(`${mex.url}?round=01`);
  await expect(page.locator(".topbar-nav a", { hasText: "Code" })).toBeVisible();
  await expect(plus(page)).toHaveCount(0);
  await page.goto(mex.url);
  await expect(plus(page)).toBeVisible();
  await fetch(`${mex.url}api/finish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await expect(plus(page)).toHaveCount(0);
});
