import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "./fixtures.ts";
import { ROOT } from "./serve.ts";

// Every page hears of changes over a WebSocket of its own (ui/events.ts).

const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const anchor = { kind: "file", file: "src/api/orders.ts" };

test("with eight pages open, a comment from the last one reaches the first", async ({ context, mex }) => {
  // More than the connections a browser makes to one server over plain HTTP.
  const pages = [];
  for (let i = 0; i < 8; i++) {
    const page = await context.newPage();
    await page.goto(`${mex.url}code`);
    await expect(page.locator("section.diff").first()).toBeVisible();
    pages.push(page);
  }
  const status = await pages[7].evaluate(
    async ({ url, anchor }) => (await fetch(url, { method: "POST", body: JSON.stringify({ anchor, text: "From the last page." }) })).status,
    { url: `${mex.api}threads`, anchor },
  );
  expect(status).toBe(200);
  await expect(pages[0].locator(".thread", { hasText: "From the last page." })).toBeVisible();
});

test("a page goes on after the server was killed, with what it missed", async ({ page, mex }) => {
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [path.join(ROOT, "dist/cli.js"), ...args, "--review", mex.dir], { env: { ...process.env, MEX_PORT: "" } });
  await page.goto(`${mex.url}code`);
  await expect(page.locator("section.diff").first()).toBeVisible();
  process.kill(JSON.parse(readFileSync(path.join(mex.dir, "..", "server.json"), "utf8")).pid, "SIGKILL");
  await expect(page.locator(".banner.warning")).toContainText("Lost the connection");
  await run("serve", "--no-open");
  try {
    // At the same address. Said before the page has found the server again, or after: it shows either way.
    await post(`${mex.api}threads`, { anchor, text: "Said meanwhile." });
    await expect(page.locator(".thread", { hasText: "Said meanwhile." })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".banner.warning")).toHaveCount(0);
  } finally {
    await run("stop");
  }
});
