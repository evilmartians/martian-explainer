import { test as base, expect } from "@playwright/test";
import path from "node:path";
import type { Thread } from "../src/core/types.ts";
import { ROOT, serveFixture } from "./serve.ts";

export interface Mex {
  /** The served copy of the fixture (the target directory). */
  dir: string;
  /** Where the review's pages are, ending in `/`. */
  url: string;
  /** Where its routes are, ending in `/`. */
  api: string;
  /** Threads of the live round, as the server stores them. */
  threads: () => Promise<Thread[]>;
}

/**
 * `mex`: a `mex serve` of its own for each test, on a copy of fixtures/sample
 * (see serve.ts). The live round starts without comments; earlier rounds keep
 * theirs.
 */
export const test = base.extend<{ mex: Mex }>({
  mex: async ({}, use) => {
    const { dir, url, api, stop } = await serveFixture(path.join(ROOT, "fixtures/sample"));
    await use({
      dir,
      url,
      api,
      threads: async () => (await (await fetch(`${api}threads`)).json()).threads,
    });
    await stop();
  },
});

export { expect };
