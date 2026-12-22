import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "dist/cli.js");

export interface Served {
  /** The served copy of the fixture (the target directory). */
  dir: string;
  /** Where the review's pages are, ending in `/`. */
  url: string;
  /** Where its routes are, ending in `/`. */
  api: string;
  /** Stops the server and removes the copy. */
  stop: () => Promise<void>;
}

/**
 * Starts the built `mex serve` on a copy of a fixture directory, so nothing
 * the server writes lands in the repository. Files a running server leaves in
 * a fixture (`server.json` would make `serve` think it is already running,
 * `viewed.json`) are not copied. Earlier rounds always keep their comments;
 * the live round keeps them only with `keepThreads`. With `agent` the server
 * has an agent to write the slices: `fake-agent/claude`,
 * found first on its PATH.
 */
export async function serveFixture(fixture: string, opts: { keepThreads?: boolean; agent?: boolean } = {}): Promise<Served> {
  const dir = await mkdtemp(path.join(tmpdir(), "mex-fixture-"));
  await cp(fixture, dir, { recursive: true, filter: (src) => !/(^|\/)(server|viewed)\.json$/.test(src) });
  if (!opts.keepThreads) {
    const rounds = (await readdir(dir)).filter((name) => /^\d+$/.test(name)).sort();
    await rm(path.join(dir, rounds.at(-1)!, "threads.json"), { force: true });
  }

  const server = spawn(process.execPath, [CLI, "serve", "--foreground", "--no-open", "--review", dir, "--port", "0", ...(opts.agent ? ["--agent", "claude"] : [])], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PATH: `${path.join(ROOT, "e2e/fake-agent")}${path.delimiter}${process.env.PATH}` },
  });
  const stop = async () => {
    server.kill();
    await rm(dir, { recursive: true, force: true });
  };
  try {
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
    const name = path.basename(dir);
    // A diff-only round is served at its Code page.
    return { dir, url: new URL(`/reviews/${name}/`, url).href, api: new URL(`/api/reviews/${name}/`, url).href, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}
