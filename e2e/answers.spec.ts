import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test as base } from "@playwright/test";
import { ROOT, serveFixture, type Served } from "./serve.ts";

// Comments are answered in the thread by sessions of the agent (e2e/fake-agent/claude). One that fails says so there.

const test = base.extend<{ mex: Served }>({
  mex: async ({}, use) => {
    const served = await serveFixture(path.join(ROOT, "fixtures/sample"), { agent: true, project: true });
    await use(served);
    await served.stop();
  },
});

const ask = (mex: Served, text: string) =>
  fetch(`${mex.api}threads`, { method: "POST", body: JSON.stringify({ anchor: { kind: "file", file: "src/api/orders.ts" }, text }) });

test("an answer that failed says why in its thread, and Retry gets it", async ({ page, mex }) => {
  const broken = path.join(mex.dir, "../../../broken");
  await writeFile(broken, "");
  await page.goto(`${mex.url}code`);
  await expect(page.locator("section.diff").first()).toBeVisible();
  await ask(mex, "the cache");
  const thread = page.locator(".thread", { hasText: "the cache" });
  await expect(thread.locator(".answer-failed")).toContainText("Not logged in");
  // The terminal agent is not asked instead, and the reviewer may go on writing.
  expect(await (await fetch(`${mex.api}wait?timeout=100`)).json()).toEqual({ type: "timeout" });
  await thread.locator("textarea").fill("Anyone?");
  await expect(thread.getByRole("button", { name: "Comment" })).toBeEnabled();

  await rm(broken);
  await thread.getByRole("button", { name: "Retry" }).click();
  await expect(thread.locator(".message.agent.draft")).toContainText("Because of");
  await expect(thread.locator(".message.agent:not(.draft)")).toHaveText(/Because of the cache/);
  await expect(thread.locator(".answer-failed")).toHaveCount(0);
  await expect(thread.locator("textarea")).toHaveValue("Anyone?");
});

test("comments of two threads are answered at the same time", async ({ page, mex }) => {
  const hold = path.join(mex.dir, "../../../hold");
  await writeFile(hold, "");
  await page.goto(`${mex.url}code`);
  await expect(page.locator("section.diff").first()).toBeVisible();
  await Promise.all([ask(mex, "one thing"), ask(mex, "another thing")]);
  await expect(page.locator(".message.agent.draft")).toHaveCount(2);
  await rm(hold);
  await expect(page.locator(".message.agent:not(.draft)", { hasText: /Because of (one|another) thing/ })).toHaveCount(2);
});
