import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { appendFile, cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ROOT } from "./serve.ts";

// Two builds of mex in one project: an agent session that goes on with the old one while the new one opens its review.

const PATCH = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n";

test("a new build replaces the server under an open page and a waiting agent", async ({ page }) => {
  const home = await mkdtemp(path.join(tmpdir(), "mex-builds-"));
  const project = path.join(home, "project");
  await cp(path.join(ROOT, "fixtures/sample"), path.join(project, ".mex/reviews/sample"), { recursive: true });
  for (const build of ["old", "new"]) {
    for (const part of ["dist", "skills", "package.json"]) await cp(path.join(ROOT, part), path.join(home, build, part), { recursive: true });
  }
  await appendFile(path.join(home, "new/dist/cli.js"), "\n// another build\n");
  const mex = (build: string, args: string[], input = "") =>
    new Promise<{ out: string; err: string }>((resolve) => {
      const child = execFile(process.execPath, [path.join(home, build, "dist/cli.js"), ...args], { cwd: project, env: { ...process.env, MEX_PORT: "" } }, (_err, out, err) => resolve({ out, err }));
      child.stdin!.end(input);
    });
  const server = (review = "one") => JSON.parse(readFileSync(path.join(project, ".mex/reviews", review, "server.json"), "utf8"));
  try {
    const { out } = await mex("old", ["start", "one", "--serve", "--no-open"], PATCH);
    const old = server();
    await mex("old", ["start", "two", "--serve", "--no-open"], PATCH);
    const two = server("two");
    await page.goto(`${out.match(/Review UI: (\S+?\/reviews\/one\/)/)![1]}code`);
    await expect(page.locator("section.diff")).toBeVisible();
    await page.evaluate(() => ((window as unknown as { old: boolean }).old = true));
    const isOld = () => page.evaluate(() => (window as unknown as { old?: boolean }).old === true);
    await page.locator("section.diff").getByRole("button", { name: /comment/i }).first().click();
    await page.locator("textarea").first().fill("Half a thought");

    const waiting = mex("old", ["wait", "--review", "one", "--timeout", "20"]);
    await expect.poll(async () => (await (await fetch(`${old.url}api/reviews/one/threads`)).json()).agentConnected).toBe(true);
    const started = await mex("new", ["start", "one", "--serve", "--no-open"], PATCH);
    expect(started.out, started.err).toContain("/reviews/one/");
    expect(server()).toMatchObject({ port: old.port });
    expect(server().pid).not.toBe(old.pid);
    expect(server().build).not.toBe(old.build);
    // The other review goes on with the old build, in its own server.
    expect((await mex("old", ["wait", "--review", "two", "--timeout", "0.1"])).out).toContain("timeout");
    expect(server("two")).toEqual(two);

    // The old session is told, by the command that waited or by the next one.
    const said = await waiting;
    if (!said.err) expect(JSON.parse(said.out)).toEqual({ type: "timeout" });
    else expect(said.err).toContain("mex was updated, restart your agent session");
    for (const args of [["wait", "--timeout", "1"], ["answer", "1", "Hi."]]) expect((await mex("old", [...args, "--review", "one"])).err).toContain("mex was updated, restart your agent session");

    // The page loads itself anew, but not under the text that is being typed.
    await expect(page.locator(".banner.warning")).toHaveCount(0);
    await page.waitForTimeout(2_500);
    expect(await isOld()).toBe(true);
    await expect(page.locator("textarea").first()).toHaveValue("Half a thought");
    await page.locator("textarea").first().fill("");
    await expect.poll(isOld).toBe(false);
    await expect(page.locator("section.diff")).toBeVisible();
  } finally {
    for (const review of ["one", "two"]) await mex("new", ["stop", "--review", review]);
    await rm(home, { recursive: true, force: true });
  }
});
