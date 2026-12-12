import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { test as base, expect } from "@playwright/test";
import { ROOT, serveFixture, type Served } from "./serve.ts";

// The reviewer's own questions: "+" in the header opens a dialog, and the agent
// answers the question with a page of its own, shown while it is written. The
// agent here is e2e/fake-agent/claude, which takes a couple of seconds a page.

const test = base.extend<{ mex: Served }>({
  mex: async ({}, use) => {
    const served = await serveFixture(path.join(ROOT, "fixtures/sample"), { agent: true });
    await use(served);
    await served.stop();
  },
});

const ID = "q01-how-is-an-order-cancelled";
const plus = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Ask a question" });
const tab = (page: import("@playwright/test").Page) => page.locator(".topbar-nav a.nav-question");

test("a question asked with + gets a page, shown while it is written, with the code it refers to", async ({ page, mex }) => {
  await page.goto(`${mex.url}code`);
  await expect(tab(page)).toHaveCount(0);
  await plus(page).click();
  const dialog = page.getByRole("dialog", { name: "Ask a question" });
  await expect(dialog.getByRole("button", { name: "Ask" })).toBeDisabled();
  await dialog.getByRole("textbox").fill("How is an order cancelled?");
  await dialog.getByRole("textbox").press("Enter");

  // The page opens at once, under a tab of its own, and says what the agent is doing.
  await expect(page).toHaveURL(new RegExp(`/questions/${ID}$`));
  await expect(dialog).toHaveCount(0);
  await expect(tab(page)).toHaveClass(/active/);
  await expect(tab(page).locator(".spinner")).toBeVisible();
  await expect(page.locator("h1")).toHaveText("How is an order cancelled?");
  await expect(page.locator(".question-status")).toContainText("Reading src/api/orders.ts");
  // It is read while it is written: the first paragraph is there before the rest.
  await expect(page.locator(".aspect-text")).toContainText("An order is cancelled by");
  await expect(page.locator(".question-status")).toContainText("writing this page");

  // Written: the agent's title, the question under it, the diff, the code as it is, a diagram.
  await expect(page.locator(".aspect-text")).toContainText("That is all.");
  await expect(page.locator(".question-status")).toHaveCount(0);
  await expect(tab(page)).toHaveText("Cancelling orders");
  await expect(tab(page).locator(".spinner")).toHaveCount(0);
  await expect(page.locator("h1")).toHaveText("Cancelling orders");
  await expect(page.locator(".question-asked")).toHaveText("How is an order cancelled?");
  await expect(page.locator(".aspect-text section.diff.embedded")).toHaveAttribute("data-path", "src/api/orders.ts");
  const snippet = page.locator(".aspect-text .snippet");
  await expect(snippet.locator(".diff-header")).toContainText("src/ui/OrderRow.tsx");
  await expect(snippet.locator(".diff-header")).toContainText("lines 1–18");
  await expect(snippet.locator("tr.line")).toHaveCount(18);
  await expect(page.locator(".aspect-text .diagram svg")).toBeVisible();
  // A link to a section of the page stays on the page.
  await page.locator(".aspect-text a", { hasText: "the rest" }).click();
  await expect(page).toHaveURL(new RegExp(`/questions/${ID}#the-row$`));

  // The page is a file of the round: edited by hand, it changes in the browser.
  const file = path.join(mex.dir, "02", "questions", `${ID}.md`);
  expect(await readFile(file, "utf8")).toMatch(/^# Cancelling orders\n\n> How is an order cancelled\?\n\nAn order is cancelled/);
  await writeFile(file, "# Edited\n\n> How is an order cancelled?\n\nBy hand.\n");
  await expect(page.locator("h1")).toHaveText("Edited");
  await expect(page.locator(".aspect-text")).toHaveText("By hand.");
});

test("a file name on a page opens the file in the other half of the page", async ({ page, mex }) => {
  await fetch(`${mex.url}api/questions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}questions/${ID}`);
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
  await expect(page.locator(".margin")).toBeVisible();
  await page.goBack();
  await expect(pane.locator(".diff-header")).toContainText("src/ui/OrderRow.tsx");
});

test("in a narrow window the text and the file are stacked, one of them folded to its bar", async ({ page, mex }) => {
  await fetch(`${mex.url}api/questions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(`${mex.url}questions/${ID}`);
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

test("the tabs of the questions that do not fit the top bar become one list", async ({ page, mex }) => {
  const ask = (question: string) => fetch(`${mex.url}api/questions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) });
  await ask("How is an order cancelled?");
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto(`${mex.url}code`);
  const list = page.getByRole("combobox", { name: "Question pages" });
  await expect(tab(page)).toHaveCount(1);
  await expect(list).toHaveCount(0);

  for (const question of ["Where is the price of an order computed?", "What happens to a refund that fails?", "Who may see the orders of a customer?"]) await ask(question);
  await expect(list).toBeVisible();
  await expect(tab(page)).toHaveCount(0);
  await expect(list.locator("option:not([hidden])")).toHaveCount(4);
  await expect(list).toHaveValue("");
  // "+" is still there, and the bar is one row.
  await expect(plus(page)).toBeVisible();
  expect((await page.locator(".topbar").boundingBox())!.height).toBe(52);

  // Picking a page opens it; the list then says which page this is.
  await list.selectOption(ID);
  await expect(page).toHaveURL(new RegExp(`/questions/${ID}$`));
  await expect(list).toHaveValue(ID);
  await expect(list).toHaveClass(/active/);

  // With room for them all, they are tabs again.
  await page.setViewportSize({ width: 2600, height: 700 });
  await expect(tab(page)).toHaveCount(4);
  await expect(list).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 700 });
  await expect(list).toHaveValue(ID);
});

test("commenting on the text closes the open file, so the comment is in sight", async ({ page, mex }) => {
  await fetch(`${mex.url}api/questions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}questions/${ID}?file=src/api/orders.ts`);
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
  await page.goto(`${mex.url}questions/${ID}?file=src/api/orders.ts`);
  await expect(page.locator(".file-pane")).toBeVisible();
  await page.locator(".aspect-text p", { hasText: "That is all." }).selectText();
  await page.mouse.up();
  await page.getByRole("button", { name: "Explain", exact: true }).click();
  await expect(page.locator(".file-pane")).toHaveCount(0);
  await expect(page.locator(".margin-card", { hasText: "Explain this, or tell me more about it." })).toBeVisible();

  // A thread asked for from the list while a file is open is shown too.
  await page.goto(`${mex.url}questions/${ID}?file=src/api/orders.ts`);
  await expect(page.locator(".file-pane")).toBeVisible();
  await page.getByRole("button", { name: /^Conversations/ }).click();
  await page.locator(".threads-popup .threads-item").first().click();
  await expect(page.locator(".file-pane")).toHaveCount(0);
  await expect(page.locator('[data-thread-id="1"]')).toBeInViewport();
});

test("the text of a page is discussed like the review's, and the thread leads back to it", async ({ page, mex }) => {
  await fetch(`${mex.url}api/questions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "How is an order cancelled?" }) });
  await page.goto(`${mex.url}questions/${ID}`);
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
  await expect(page).toHaveURL(new RegExp(`/questions/${ID}$`));
  await expect(page.locator('[data-thread-id="1"]')).toBeInViewport();
});

test("a page the agent could not write says why and can be asked for again", async ({ page, mex }) => {
  await page.goto(mex.url);
  await plus(page).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Will this fail?");
  await page.getByRole("dialog").getByRole("button", { name: "Ask" }).click();
  await expect(page.locator(".question-status")).toContainText("could not write this page");
  await expect(page.locator(".question-status")).toContainText("out of tokens");
  await expect(tab(page).locator(".nav-question-title")).toHaveClass(/failed/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".question-status")).toContainText("out of tokens");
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
