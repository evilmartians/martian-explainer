// Retakes the README screenshots (docs/*.jpg) from the demo review in
// fixtures/readme, so they follow the UI: `pnpm run screenshots` after a UI
// change, then look at the images and commit them. `pnpm run screenshots ui
// decisions` retakes only those; `--no-build` skips the build when dist/ is
// already current.
//
// It serves a copy of the fixture with the built CLI, as the e2e tests do, and
// shoots each page in headless Chromium and frames it, so the result does not depend on the
// machine's browser, theme or window size.

import { chromium, type Locator, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import path from "node:path";
import { ROOT, serveFixture } from "../e2e/serve.ts";

/**
 * CSS pixels; the images are twice that, for high-density screens. Just above
 * the 1024px breakpoint under which the UI switches to its compact layout
 * (no sticky header), and no wider, so the text stays readable in the README.
 */
const WIDTH = 1040;
const SCALE = 2;
const JPEG_QUALITY = 80;
/**
 * Each shot is put on a backdrop with a border and a shadow, so that it reads
 * as a picture of the app and not as a part of the README, on GitHub's light
 * and dark pages alike. CSS pixels on every side.
 */
const FRAME_PADDING = 32;
const FRAME_CSS = `
  body { margin: 0; padding: ${FRAME_PADDING}px; background: linear-gradient(135deg, #e6e9f2, #f3e6ee); }
  img { display: block; width: ${WIDTH}px; border-radius: 10px; outline: 1px solid rgba(20, 20, 40, 0.14);
    box-shadow: 0 1px 2px rgba(20, 20, 40, 0.08), 0 12px 32px rgba(20, 20, 40, 0.16); }
`;

interface Shot {
  /** docs/<name>.jpg */
  name: string;
  /** Page of the UI, relative to the server root. */
  path: string;
  /** Height of the image in CSS pixels. */
  height: number;
  /** Brings the part to show on screen; the page is shot from its top otherwise. */
  prepare?: (page: Page) => Promise<void>;
}

const SHOTS: Shot[] = [
  { name: "ui", path: "aspects/02-explain-ui-changes-and-how-to-see-them", height: 860 },
  {
    name: "compromises",
    path: "",
    height: 845,
    prepare: (page) => scrollBelowHeader(page, page.getByRole("heading", { name: "Point out changes with a wide blast radius" })),
  },
  {
    name: "tasks",
    path: "code",
    height: 880,
    // The whole conversation with its requested change, and the commented lines above it.
    prepare: (page) =>
      page.locator(".thread").first().evaluate((el) => {
        el.scrollIntoView({ block: "end" });
        window.scrollBy(0, 24);
      }),
  },
  { name: "decisions", path: "decisions", height: 845 },
];

/** Scrolls so that the card with this heading starts right under the sticky header. */
async function scrollBelowHeader(page: Page, heading: Locator) {
  await heading.evaluate((el) => {
    const card = el.parentElement!;
    const header = document.querySelector(".masthead")!;
    const gap = 24;
    window.scrollBy(0, card.getBoundingClientRect().top - header.getBoundingClientRect().bottom - gap);
  });
}

const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith("--"));
const unknown = names.filter((n) => !SHOTS.some((s) => s.name === n));
if (unknown.length > 0) {
  console.error(`Unknown screenshot: ${unknown.join(", ")}. There are: ${SHOTS.map((s) => s.name).join(", ")}`);
  process.exit(1);
}
const shots = names.length > 0 ? SHOTS.filter((s) => names.includes(s.name)) : SHOTS;

if (!args.includes("--no-build")) execSync("pnpm run build", { cwd: ROOT, stdio: "inherit" });

const mex = await serveFixture(path.join(ROOT, "fixtures/readme"), { keepThreads: true });
// The header says "agent connected" while an agent waits for comments, as in a real review.
const agent = new AbortController();
fetch(`${mex.url}api/wait?timeout=600000`, { signal: agent.signal }).catch(() => {});
const browser = await chromium.launch();
try {
  for (const shot of shots) {
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: shot.height },
      deviceScaleFactor: SCALE,
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    await page.goto(mex.url + shot.path, { waitUntil: "networkidle" });
    await page.getByText("agent connected").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await shot.prepare?.(page);
    const app = await page.screenshot({ type: "png", animations: "disabled", caret: "hide" });
    await page.close();

    const file = path.join(ROOT, "docs", `${shot.name}.jpg`);
    const frame = await browser.newPage({
      viewport: { width: WIDTH + 2 * FRAME_PADDING, height: shot.height + 2 * FRAME_PADDING },
      deviceScaleFactor: SCALE,
    });
    await frame.setContent(`<style>${FRAME_CSS}</style><img src="data:image/png;base64,${app.toString("base64")}">`, { waitUntil: "load" });
    await frame.screenshot({ path: file, type: "jpeg", quality: JPEG_QUALITY });
    await frame.close();
    console.log(path.relative(ROOT, file));
  }
} finally {
  agent.abort();
  await browser.close();
  await mex.stop();
}
