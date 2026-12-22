import { test as base, expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, serveFixture, reopen } from "./serve.ts";

// Images on the Code page. fixtures/images is a round whose diff changes one
// image (240x160 -> 320x160), adds one and deletes one; their content is in
// the round's blobs/. It also has an image the server has no content for and
// a binary file that is not an image.

const test = base.extend<{ served: { dir: string; url: string; api: string }; url: string }>({
  served: async ({}, use) => {
    const { dir, url, api, stop } = await serveFixture(path.join(ROOT, "fixtures/images"));
    await use({ dir, url, api });
    await stop();
  },
  url: async ({ served }, use) => use(served.url),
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
  // The slider's thumb is the line.
  await expect(slider).toHaveValue("25");
  await slider.fill("60");
  await expect(top).toHaveCSS("clip-path", "inset(0px 0px 0px 60%)");
  // A press that began outside the image does not move the line when it passes over it.
  await page.mouse.move(box.x - 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.1, box.y + 20);
  await page.mouse.up();
  await expect(top).toHaveCSS("clip-path", "inset(0px 0px 0px 60%)");

  // Onion skin has a setting of its own.
  await card.getByRole("button", { name: "Onion skin" }).click();
  await expect(top).toHaveCSS("clip-path", "none");
  await expect(slider).toHaveValue("50");
  await slider.fill("100");
  await expect(top).toHaveCSS("opacity", "1");
  await slider.fill("0");
  await expect(top).toHaveCSS("opacity", "0");
  await card.getByRole("button", { name: "Swipe" }).click();
  await expect(slider).toHaveValue("60");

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

test("a file that takes the place of an image in the diff shows nothing of that image", async ({ page, served }) => {
  await page.goto(`${served.url}code`);
  await expect(shown(page, "web/img/card.png")).toHaveCount(2);
  await file(page, "web/img/card.png").getByRole("button", { name: "Swipe" }).click();
  const patch = path.join(served.dir, "01/diff.patch");
  const text = await readFile(patch, "utf8");

  // The review is refetched and merged in place: the same `Diff` now has an added image.
  await writeFile(patch, text.replace("index 0163c6a..1840da8 100644", "new file mode 100644\nindex 0000000..1840da8"));
  await reopen(served);
  const card = file(page, "web/img/card.png");
  await expect(card.locator(".badge-added")).toBeVisible();
  await expect(shown(page, "web/img/card.png")).toHaveCount(1);
  await expect(card.locator(".image-new figcaption")).toHaveText("320 × 160 · 771 B");
  await expect(card.locator(".image-modes")).toHaveCount(0);

  // And then a file that is no image.
  await writeFile(patch, text.replaceAll("web/img/card.png", "web/img/card.woff2"));
  await reopen(served);
  await expect(file(page, "web/img/card.woff2")).toContainText("Binary file not shown.");
  await expect(shown(page, "web/img/card.woff2")).toHaveCount(0);
});

test("the header of a binary file keeps its actions at the right end", async ({ page, url }) => {
  await page.goto(`${url}code`);
  const right = async (name: string) => {
    const header = (await file(page, name).locator(".diff-header").boundingBox())!;
    const actions = (await file(page, name).locator(".diff-actions").boundingBox())!;
    return header.x + header.width - (actions.x + actions.width);
  };
  await expect(file(page, "web/img/card.png").locator(".diff-header .stat")).toHaveText("");
  expect(await right("web/img/card.png")).toBe(await right("web/card.css"));
  expect(await right("web/fonts/inter.woff2")).toBe(await right("web/card.css"));
});

test("only the images the diff names are served", async ({ served: { api } }) => {
  const get = (query: string) => fetch(`${api}blob?${query}`);
  const ok = await get("path=web/img/card.png&side=new");
  expect([ok.status, ok.headers.get("content-type"), ok.headers.get("content-security-policy")]).toEqual([200, "image/png", "sandbox"]);
  expect(ok.headers.get("cache-control")).toBe("no-cache");
  // The page asks by content, which never changes, and for the size alone.
  const head = await fetch(`${api}blob?path=web/img/card.png&side=new&v=1840da8`, { method: "HEAD" });
  expect([head.status, head.headers.get("content-length"), head.headers.get("cache-control")]).toEqual([200, "771", "private, max-age=31536000, immutable"]);
  expect(await head.text()).toBe("");
  expect((await get("path=web/img/card.png&side=old&full=1")).status).toBe(200); // a full round has no other diff
  expect((await get("path=web/img/badge.png&side=old")).status).toBe(404); // added: no old side
  expect((await get("path=web/fonts/inter.woff2&side=new")).status).toBe(404);
  expect((await get("path=web/card.css&side=new")).status).toBe(404);
  expect((await get("path=../review.json&side=new")).status).toBe(404);
});
