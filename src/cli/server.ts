// The project's server, as the commands see it: finding it, starting it when
// there is none, and asking it for something.

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BUILD, BUILD_HEADER, OTHER_BUILD } from "../server/build.ts";
import { readServerInfo, type ServerInfo, type ServerStatus } from "../server/serverInfo.ts";

const LOCK_FILE = "server.lock";
const LOG_FILE = "server.log";
/** How long a server may take to start, or to answer that it is there. */
const PATIENCE_MS = 20_000;

/** How to run the server when it is not running. */
export interface ServerWish {
  host?: string;
  port?: number;
  /** In minutes. */
  idleTimeout?: string;
  /** A server of another build makes place for one of this build. Without it, the command is refused. */
  replace?: boolean;
}

export const hostFor = (reviewsDir: string, wish: ServerWish) => wish.host ?? (process.env.MEX_HOST || readServerInfo(reviewsDir)?.host || "127.0.0.1");
export const portFor = (wish: ServerWish) => wish.port ?? (Number(process.env.MEX_PORT) || undefined);

/** The running server of the project; null when there is none. */
export async function findServer(reviewsDir: string): Promise<ServerInfo | null> {
  const info = readServerInfo(reviewsDir);
  if (!info || info.stopped) return null;
  const deadline = Date.now() + PATIENCE_MS;
  for (;;) {
    try {
      const res = await fetch(new URL("/api/server", info.url), { signal: AbortSignal.timeout(5_000) });
      const status = (await res.json()) as Partial<ServerStatus>;
      // The port, or the process id, may be another program's by now.
      return status.reviewsDir === realpathSync(reviewsDir) ? { ...info, build: status.build ?? "" } : null;
    } catch (err) {
      // Nobody listens there, or whoever does is not a mex server.
      if ((err as Error).name !== "TimeoutError" || !alive(info.pid)) return null;
      // It is there and busy: a second one next to it would write the same files.
      if (Date.now() > deadline) throw new Error(`the server of this project (process ${info.pid}) does not answer`);
    }
  }
}

/** The running server of the project, started when there is none. */
export async function ensureServer(reviewsDir: string, wish: ServerWish = {}): Promise<ServerInfo> {
  const running = await findServer(reviewsDir);
  if (running?.build === BUILD) return running;
  if (running && !wish.replace) throw new Error(OTHER_BUILD);
  mkdirSync(reviewsDir, { recursive: true });
  return withLock(reviewsDir, async () => {
    // Another command may have been faster.
    const found = await findServer(reviewsDir);
    if (found?.build === BUILD) return found;
    if (found && !wish.replace) throw new Error(OTHER_BUILD);
    if (found) await stopServer(found, true);
    return spawnServer(reviewsDir, wish);
  });
}

async function spawnServer(reviewsDir: string, wish: ServerWish): Promise<ServerInfo> {
  const port = portFor(wish);
  const args = ["server", reviewsDir, "--host", hostFor(reviewsDir, wish), ...(port ? ["--port", String(port)] : []), ...(wish.idleTimeout ? ["--idle-timeout", wish.idleTimeout] : [])];
  const logFile = path.join(reviewsDir, LOG_FILE);
  const log = openSync(logFile, "w");
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...args], { detached: true, stdio: ["ignore", log, log], windowsHide: true });
  closeSync(log);
  let ended = false;
  child.on("exit", () => (ended = true));
  child.on("error", () => (ended = true));
  child.unref();
  const deadline = Date.now() + PATIENCE_MS;
  while (!ended && Date.now() < deadline) {
    // Its own file, not one that an earlier server left.
    if (readServerInfo(reviewsDir)?.pid === child.pid) {
      const info = await findServer(reviewsDir);
      if (info) return info;
    }
    await pause(50);
  }
  const said = readFileSync(logFile, "utf8").trim();
  throw new Error(`the server did not start${said ? `: ${said.split("\n").at(-1)}` : ""}`);
}

/** Runs `work` while no other command starts, replaces or looks for a server to start. */
export async function withLock<T>(reviewsDir: string, work: () => Promise<T>): Promise<T> {
  const file = path.join(reviewsDir, LOCK_FILE);
  const deadline = Date.now() + 2 * PATIENCE_MS;
  while (!take(file)) {
    if (Date.now() > deadline) throw new Error(`another mex command is starting the server and does not finish (${file})`);
    await pause(50);
  }
  try {
    return await work();
  } finally {
    rmSync(file, { force: true });
  }
}

function take(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  const owner = ownerOf(file);
  if (owner === null || alive(owner)) return false;
  // Left by a command that was killed. Taken away under another name first: if it is not that one any more
  // (another command was faster and holds the lock now), it is put back.
  const aside = `${file}.${process.pid}`;
  try {
    renameSync(file, aside);
    if (ownerOf(aside) === owner) rmSync(aside, { force: true });
    else renameSync(aside, file);
  } catch {
    // gone already
  }
  return false; // the next try takes it
}

/** Null when there is no telling: the lock is gone, or its owner has not written its name yet. */
function ownerOf(file: string): number | null {
  try {
    return Number(readFileSync(file, "utf8")) || null;
  } catch {
    return null;
  }
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by somebody else
  }
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The server could not be reached, or went away before it answered. */
export class Unreachable extends Error {}

/** Asks the server for something; throws with the reason when it says no. */
export async function ask<T>(server: ServerInfo, route: string, body?: unknown): Promise<T> {
  let res: Response;
  let answer: unknown;
  try {
    res = await fetch(new URL(route, server.url), body === undefined ? { headers: { [BUILD_HEADER]: BUILD } } : { method: "POST", headers: { "Content-Type": "application/json", [BUILD_HEADER]: BUILD }, body: JSON.stringify(body) });
    answer = await res.json();
  } catch {
    throw new Unreachable("the mex server went away before it answered");
  }
  if (!res.ok) throw new Error((answer as { error?: string }).error ?? String(res.status));
  return answer as T;
}

/** Stops the server and waits until its port is free. Returns the reviews that somebody was using. */
export async function stopServer(server: ServerInfo, replaced = false): Promise<string[]> {
  const { open } = await ask<{ open: string[] }>(server, "/api/server/stop", { replaced });
  const deadline = Date.now() + PATIENCE_MS;
  while (alive(server.pid)) {
    if (Date.now() > deadline) throw new Error(`the server (process ${server.pid}) does not stop`);
    await pause(20);
  }
  return open;
}
