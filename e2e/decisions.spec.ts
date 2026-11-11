import { rm } from "node:fs/promises";
import path from "node:path";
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
