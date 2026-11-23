import { rm } from "node:fs/promises";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The Decisions page lists the fixture's decision log (fixtures/sample/breadcrumbs.jsonl):
// an approved plan, an asked question, two agent's calls and a discussed one.

test("decisions are collapsed questions that expand to the decision and why", async ({ page, mex }) => {
  await page.goto(`${mex.url}decisions`);
  await expect(page.getByRole("link", { name: /Decisions\s*5/ })).toBeVisible();
  const decisions = page.locator("details.decision");
  await expect(decisions).toHaveCount(5);
  await expect(decisions.locator(".decision-body").first()).toBeHidden();

  const refund = decisions.filter({ hasText: "Should cancelling refund the payment?" });
  await refund.locator("summary").click();
  await expect(refund.getByText("No, it only flips the status")).toBeVisible();
  await expect(refund.getByText("The payments client has no refund method yet")).toBeVisible();
  await expect(refund.getByText("Block cancelling paid orders until refunds exist")).toBeVisible();

  // The file is in the reviewed diff: the link opens it on the Code page.
  await refund.getByRole("link", { name: "src/api/orders.ts" }).click();
  await expect(page).toHaveURL(/\/code#file-src-api-orders-ts$/);
});

test("the filter narrows to one source, Expand all opens what is shown", async ({ page, mex }) => {
  await page.goto(`${mex.url}decisions`);
  await page.getByRole("button", { name: /agent's call\s*2/ }).click();
  const decisions = page.locator("details.decision");
  await expect(decisions).toHaveCount(2);
  await expect(decisions.locator(".source-badge")).toHaveText(["agent's call", "agent's call"]);

  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(decisions.locator(".decision-body")).toHaveCount(2);
  for (const body of await decisions.locator(".decision-body").all()) await expect(body).toBeVisible();
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(decisions.locator(".decision-body").first()).toBeHidden();

  await page.getByRole("button", { name: /^All/ }).click();
  await expect(decisions).toHaveCount(5);
});

test("an approved plan shows the plan itself", async ({ page, mex }) => {
  await page.goto(`${mex.url}decisions`);
  const plan = page.locator("details.decision.source-plan");
  await plan.locator("summary").click();
  await expect(plan.locator(".decision-details h1")).toHaveText("Order statuses and cancelling pending orders");
  await expect(plan.getByText("Decision", { exact: true })).toHaveCount(0);
});

test("without logged decisions there is no Decisions link; the page itself says why", async ({ page, mex }) => {
  await rm(path.join(mex.dir, "breadcrumbs.jsonl"));
  await page.goto(mex.url);
  await expect(page.locator(".aspect-card").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Code" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Decisions/ })).toHaveCount(0);

  await page.goto(`${mex.url}decisions`);
  // The fixture has no project, so no branch.
  await expect(page.getByText("This review has no decision log.")).toBeVisible();
});

// Discussing decisions: threads in the margin, on a selected piece of a decision or on the whole of it.

const REFUND = { id: "d4c3f6a5", question: "Should cancelling refund the payment?" };
const RELOAD = { id: "e5b4a7f6", question: "Where does the orders table reload after a cancel?" };

/** Selects the text of `el` with the mouse, from its first character to its last. */
async function select(page: Page, el: Locator) {
  const r = await el.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    const first = rects[0], last = rects[rects.length - 1];
    return { sx: first.left + 1, sy: first.top + first.height / 2, ex: last.right - 1, ey: last.top + last.height / 2 };
  });
  await page.mouse.move(r.sx, r.sy);
  await page.mouse.down();
  await page.mouse.move(r.ex, r.ey, { steps: 8 });
  await page.mouse.up();
}

test("Discuss starts a thread on the decision as a whole, beside it", async ({ page, mex }) => {
  await page.goto(`${mex.url}decisions`);
  const refund = page.locator("details.decision", { hasText: REFUND.question });
  // Only an expanded decision shows the button: the collapsed list stays plain.
  await expect(refund.getByRole("button", { name: "Discuss" })).toBeHidden();
  await refund.locator("summary").click();
  await refund.getByRole("button", { name: "Discuss" }).click();

  const card = page.locator(".margin-card.active");
  await expect(card.locator(".margin-quote")).toHaveText(REFUND.question);
  await card.locator("textarea").fill("Is skipping the refund safe to ship?");
  await card.getByRole("button", { name: "Comment" }).click();

  const thread = page.locator(".margin-card .thread");
  await expect(thread).toContainText("Is skipping the refund safe to ship?");
  expect((await mex.threads()).map((t) => t.anchor)).toEqual([{ kind: "decision", decision: REFUND.id, question: REFUND.question }]);
  // The card sits at the height of its decision.
  // (once placed: the card slides there)
  const offset = async () => Math.abs((await page.locator(".margin-card").boundingBox())!.y - (await refund.boundingBox())!.y);
  await expect.poll(offset).toBeLessThan(2);
});

test("a selected piece of a decision is commented on or explained", async ({ page, mex }) => {
  await page.goto(`${mex.url}decisions`);
  const refund = page.locator("details.decision", { hasText: REFUND.question });

  // A piece of the question: selecting it does not open the decision.
  await select(page, refund.locator(".decision-question"));
  await expect(refund.locator(".decision-body")).toBeHidden();
  await page.locator(".selection-popover").getByRole("button", { name: "Explain" }).click();
  await expect(page.locator(".margin-card .thread")).toContainText("Explain this");

  await refund.locator("summary .chevron").click();
  await select(page, refund.locator(".decision-answer"));
  await page.locator(".selection-popover").getByRole("button", { name: "Comment" }).click();
  const card = page.locator(".margin-card.active");
  await expect(card.locator(".margin-quote")).toContainText("it only flips the status");
  await card.locator("textarea").fill("Who follows up on the TODO?");
  await card.getByRole("button", { name: "Comment" }).click();
  await expect(page.locator(".margin-card .thread")).toHaveCount(2);

  // A selection from the question into the text: the badge and the button between them are not quoted.
  await page.mouse.click(5, 300);
  const from = (await refund.locator(".decision-question").boundingBox())!;
  const to = (await refund.locator(".decision-answer").boundingBox())!;
  await page.mouse.move(from.x + 1, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.locator(".selection-popover").getByRole("button", { name: "Comment" }).click();
  await expect(card.locator(".margin-quote")).toContainText(REFUND.question);
  await expect(card.locator(".margin-quote")).not.toContainText(/agent's call|Discuss/);
  // The filter does not take away the decision being commented on, with what is typed.
  await card.locator("textarea").fill("An unsent thought");
  await page.getByRole("button", { name: /approved plan/ }).click();
  await expect(card.locator("textarea")).toHaveValue("An unsent thought");
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("details.decision")).toHaveCount(1);

  const anchors = (await mex.threads()).map((t) => t.anchor);
  expect(anchors[0]).toEqual({ kind: "decision", decision: REFUND.id, question: REFUND.question, quote: REFUND.question });
  expect(anchors[1]).toMatchObject({ kind: "decision", decision: REFUND.id, quote: expect.stringContaining("a TODO marks where the payments call goes") });
});

test("Conversations lists a thread on a decision and leads to it, through the filter", async ({ page, mex }) => {
  const anchor = { kind: "decision", decision: RELOAD.id, question: RELOAD.question, quote: "one source of truth" };
  const res = await fetch(`${mex.url}api/threads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ anchor, text: "For which list?" }) });
  expect(res.ok).toBe(true);

  await page.goto(`${mex.url}decisions`);
  await page.getByRole("button", { name: /agent's call\s*2/ }).click();
  await expect(page.locator(".margin-card")).toHaveCount(0);

  await page.getByRole("button", { name: /^Conversations/ }).click();
  const popup = page.locator(".threads-popup");
  await expect(popup.locator(".threads-group-title")).toHaveText([`Decision: ${RELOAD.question}`]);
  await popup.locator(".threads-item", { hasText: "one source of truth" }).click();

  await expect(page.locator("details.decision")).toHaveCount(5);
  await expect(page.locator('[data-thread-id="1"]')).toBeInViewport({ ratio: 1 });
  const reload = page.locator("details.decision", { hasText: RELOAD.question });
  await expect(reload.getByText("one source of truth")).toBeVisible();

  // On the page already, its decision collapsed: the decision opens for the quoted passage.
  await reload.locator("summary .chevron").click();
  await expect(reload.locator(".decision-body")).toBeHidden();
  await page.getByRole("button", { name: /^Conversations/ }).click();
  await popup.locator(".threads-item").click();
  await expect(reload.getByText("one source of truth")).toBeVisible();

  // From another page too.
  await page.goto(mex.url);
  await page.getByRole("button", { name: /^Conversations/ }).click();
  await popup.locator(".threads-item").click();
  await expect(page).toHaveURL(/\/decisions$/);
  await expect(page.locator('[data-thread-id="1"]')).toBeInViewport({ ratio: 1 });
});
