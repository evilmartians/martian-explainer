import { test as base, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Thread } from "../src/core/types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = path.join(ROOT, "fixtures/sample");
const CLI = path.join(ROOT, "dist/cli.js");

export interface Mex {
  /** The served copy of the fixture (the target directory). */
  dir: string;
  /** Base URL of the server, ending in `/`. */
  url: string;
  /** Threads of the live round, as the server stores them. */
  threads: () => Promise<Thread[]>;
}

/**
 * `mex`: a `mex serve` of its own for each test, on a copy of fixtures/sample.
 * Files a running server leaves in the fixture (`server.json` would make
 * `serve` think it is already running, `viewed.json`) are not copied, and the
 * live round starts without comments; earlier rounds keep theirs.
 */
export const test = base.extend<{ mex: Mex }>({
  mex: async ({}, use) => {
    const dir = await mkdtemp(path.join(tmpdir(), "mex-e2e-"));
    await cp(FIXTURE, dir, { recursive: true, filter: (src) => !/(^|\/)(server|viewed)\.json$/.test(src) });
    const rounds = (await readdir(dir)).filter((name) => /^\d+$/.test(name)).sort();
    await rm(path.join(dir, rounds.at(-1)!, "threads.json"), { force: true });

    const server = spawn(process.execPath, [CLI, "serve", "--foreground", "--no-open", "--review", dir, "--port", "0"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const url = await new Promise<string>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error(`mex serve did not start:\n${output}`)), 15_000);
      const read = (chunk: Buffer) => {
        output += chunk;
        const m = output.match(/ at (http:\/\/\S+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      server.stdout.on("data", read);
      server.stderr.on("data", read);
      server.on("exit", (code) => reject(new Error(`mex serve exited with ${code}:\n${output}`)));
    });

    await use({
      dir,
      url,
      threads: async () => (await (await fetch(`${url}api/threads`)).json()).threads,
    });

    server.kill();
    await rm(dir, { recursive: true, force: true });
  },
});

export { expect };
