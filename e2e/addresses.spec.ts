import { readdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "./fixtures.ts";

// Every page is under the address of its review: `/reviews/<name>/...`.

test("the bare address leads to the review, and every page can be opened by its own address", async ({ page, mex }) => {
  await page.goto(new URL("/", mex.url).href);
  await expect(page).toHaveURL(mex.url);
  const aspect = (await readdir(path.join(mex.dir, "02", "aspects"))).sort()[0].replace(/\.md$/, "");
  for (const [address, shown] of [
    ["", ".aspect-card, main.page"],
    ["code", "section.diff"],
    ["decisions", "details.decision"],
    [`aspects/${aspect}`, ".aspect-text"],
    ["?round=01", ".banner"],
  ]) {
    await page.goto(mex.url + address);
    await expect(page.locator(shown).first()).toBeVisible();
    await page.reload();
    await expect(page.locator(shown).first()).toBeVisible();
    await expect(page).toHaveURL(mex.url + address);
  }
});

test("another review's address is not answered with this one's", async ({ mex }) => {
  const res = await fetch(new URL("/api/reviews/other/threads", mex.url));
  expect([res.status, (await res.json()).error]).toEqual([404, "no review other here"]);
});
