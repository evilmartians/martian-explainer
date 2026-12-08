import { test as base, expect, type Page } from "@playwright/test";
import path from "node:path";
import { ROOT, serveFixture } from "./serve.ts";

// Images on the Code page. fixtures/images is a round whose diff changes one
// image (240x160 -> 320x160), adds one and deletes one; their content is in
// the round's blobs/. It also has an image the server has no content for and
// a binary file that is not an image.

const test = base.extend<{ url: string }>({
  url: async ({}, use) => {
    const { url, stop } = await serveFixture(path.join(ROOT, "fixtures/images"));
    await use(new URL("/", url).href); // a diff-only round is served at its Code page
    await stop();
  },
});

const file = (page: Page, name: string) => page.locator(`section.diff[data-path="${name}"]`);
const shown = (page: Page, name: string) => file(page, name).locator("img");
const drawn = (img: ReturnType<typeof shown>) => img.evaluateAll((els) => els.map((el) => [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight]));

test("a changed image is shown before and after, with the size of each", async ({ page, url }) => {
  await page.goto(`${url}code`);
  const card = file(page, "web/img/card.png");
  await expect(shown(page, "web/img/card.png")).toHaveCount(2);
  expect(await drawn(shown(page, "web/img/card.png"))).toEqual([[240, 160], [320, 160]]);
  await expect(card.locator(".image-old figcaption")).toHaveText("Before240 × 160 · 665 B");
  await expect(card.locator(".image-new figcaption")).toHaveText("After320 × 160 · 771 B");
  await expect(card).not.toContainText("Binary file not shown");
});

test("an added and a deleted image are shown alone", async ({ page, url }) => {
  await page.goto(`${url}code`);
  await expect(shown(page, "web/img/badge.png")).toHaveCount(1);
  await expect(file(page, "web/img/badge.png").locator(".image-new figcaption")).toHaveText("96 × 96 · 411 B");
  await expect(file(page, "web/img/badge.png").locator(".image-modes")).toHaveCount(0);
  await expect(shown(page, "web/img/icon.png")).toHaveCount(1);
  await expect(file(page, "web/img/icon.png").locator(".image-old figcaption")).toHaveText("48 × 48 · 205 B");
});

test("swipe and onion skin lay the new image over the old one", async ({ page, url }) => {
  await page.goto(`${url}code`);
  const card = file(page, "web/img/card.png");
  const stage = card.locator(".image-stage");
  const top = card.locator(".image-layer").nth(1);
  const slider = card.getByRole("slider");

  await card.getByRole("button", { name: "Swipe" }).click();
  await expect(stage).toBeVisible();
  await expect(top).toHaveCSS("clip-path", "inset(0px 0px 0px 50%)");
  // Both at one scale: the old image is three quarters as wide as the new one.
  const [before, after] = await card.locator(".image-layer img").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  expect(before / after).toBeCloseTo(0.75, 2);
  // The line follows the pointer.
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.25, box.y + 20);
  await page.mouse.up();
  await expect(top).toHaveCSS("clip-path", "inset(0px 0px 0px 25%)");
  await expect(slider).toHaveValue("75");

  await card.getByRole("button", { name: "Onion skin" }).click();
  await expect(top).toHaveCSS("clip-path", "none");
  await slider.fill("100");
  await expect(top).toHaveCSS("opacity", "1");
  await slider.fill("0");
  await expect(top).toHaveCSS("opacity", "0");

  await card.getByRole("button", { name: "2-up" }).click();
  await expect(stage).toHaveCount(0);
  await expect(shown(page, "web/img/card.png")).toHaveCount(2);
});

test("an image without content and a binary file that is no image keep the note", async ({ page, url }) => {
  await page.goto(`${url}code`);
  await expect(file(page, "web/img/photo.jpg")).toContainText("Binary file not shown.");
  await expect(file(page, "web/fonts/inter.woff2")).toContainText("Binary file not shown.");
  await expect(shown(page, "web/img/photo.jpg")).toHaveCount(0);
});

test("only the images the diff names are served", async ({ url }) => {
  const get = (query: string) => fetch(`${url}api/blob?${query}`);
  const ok = await get("path=web/img/card.png&side=new");
  expect([ok.status, ok.headers.get("content-type"), ok.headers.get("content-security-policy")]).toEqual([200, "image/png", "sandbox"]);
  expect((await get("path=web/img/badge.png&side=old")).status).toBe(404); // added: no old side
  expect((await get("path=web/fonts/inter.woff2&side=new")).status).toBe(404);
  expect((await get("path=web/card.css&side=new")).status).toBe(404);
  expect((await get("path=../review.json&side=new")).status).toBe(404);
});
