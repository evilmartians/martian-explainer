import { test as base, expect } from "@playwright/test";
import path from "node:path";
import type { Thread } from "../src/core/types.ts";
import { ROOT, serveFixture } from "./serve.ts";

export interface Mex {
  /** The served copy of the fixture (the target directory). */
  dir: string;
  /** Base URL of the server, ending in `/`. */
  url: string;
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
    const { dir, url, stop } = await serveFixture(path.join(ROOT, "fixtures/sample"));
    await use({
      dir,
      url,
      threads: async () => (await (await fetch(`${url}api/threads`)).json()).threads,
    });
    await stop();
  },
});

export { expect };
