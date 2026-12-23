// The server of a review (or a grill), as the commands see it: finding it,
// starting it when there is none, and asking it for something. Each review has
// one of its own, so whatever happens to it happens to that review alone.

import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { listRounds, removeServerFiles } from "../hosts/local/store/rounds.ts";
import { BUILD, BUILD_HEADER, OTHER_BUILD } from "../server/build.ts";
import { placeOf, readServerInfo, type ServerInfo, type ServerStatus } from "../server/serverInfo.ts";

const LOCK_FILE = "server.lock";
const LOG_FILE = "server.log";
/** How long a server may take to start, or to answer that it is there. */
const PATIENCE_MS = 20_000;
/** A command writes its process id into the lock at once: a lock still without one was left by a command that died. */
const UNSIGNED_LOCK_MS = 5_000;

/** How to run the server when it is not running. */
export interface ServerWish {
  host?: string;
  port?: number;
  /** In minutes. */
  idleTimeout?: string;
  /** A server of another build makes place for one of this build. Without it, the command is refused. */
  replace?: boolean;
}

/** A server that takes the place of one that died or is replaced listens where that one did. One that was stopped is over, and `--host` with it. */
export function hostFor(reviewDir: string, wish: ServerWish): string {
  const last = readServerInfo(reviewDir);
  return wish.host ?? (process.env.MEX_HOST || (last && !last.stopped && last.host) || "127.0.0.1");
}

export const portFor = (wish: ServerWish) => wish.port ?? (Number(process.env.MEX_PORT) || undefined);

/** The running server of the review; null when there is none. */
export async function findServer(reviewDir: string): Promise<ServerInfo | null> {
  const info = readServerInfo(reviewDir);
  if (!info || info.stopped) return null;
  const place = placeOf(reviewDir);
  const deadline = Date.now() + PATIENCE_MS;
  for (;;) {
    let status: Partial<ServerStatus>;
    try {
      const res = await fetch(new URL("/api/server", info.url), { signal: AbortSignal.timeout(5_000) });
      status = (await res.json()) as Partial<ServerStatus>;
    } catch (err) {
      // Nobody listens there, or whoever does is not a mex server.
      if ((err as Error).name !== "TimeoutError" || !alive(info.pid)) return null;
      // It is there and busy: a second one next to it would write the same files.
      if (Date.now() > deadline) throw new Error(`the server of this review (process ${info.pid}) does not answer`);
      continue;
    }
    if (status.reviewDir === place) return { ...info, build: status.build ?? "" };
    // Two servers would write the same files, and one has the code of only one project.
    if (status.reviewDir && existsSync(status.reviewDir) && realpathSync(status.reviewDir) === realpathSync(reviewDir)) {
      throw new Error(`this review is also one of ${path.resolve(status.reviewDir, "../../..")}, whose server is running: each checkout needs a .mex of its own`);
    }
    // The port, or the process id, may be another program's by now.
    return null;
  }
}

/** The running server of the review, started when there is none. */
export async function ensureServer(reviewDir: string, wish: ServerWish = {}): Promise<ServerInfo> {
  const running = await findServer(reviewDir);
  if (running?.build === BUILD) return running;
  if (running && !wish.replace) throw new Error(OTHER_BUILD);
  const started = withLock(reviewDir, async () => {
    // Another command may have been faster.
    const found = await findServer(reviewDir);
    if (found?.build === BUILD) return found;
    if (found && !wish.replace) throw new Error(OTHER_BUILD);
    if (found) await stopServer(found, true);
    return spawnServer(reviewDir, wish);
  });
  return started.catch((err) => {
    // A new review has a directory only for its server so far.
    if (listRounds(reviewDir).length === 0) removeServerFiles(reviewDir);
    throw err;
  });
}

async function spawnServer(reviewDir: string, wish: ServerWish): Promise<ServerInfo> {
  const port = portFor(wish);
  const args = ["server", reviewDir, "--host", hostFor(reviewDir, wish), ...(port ? ["--port", String(port)] : []), ...(wish.idleTimeout ? ["--idle-timeout", wish.idleTimeout] : [])];
  const logFile = path.join(reviewDir, LOG_FILE);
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
    if (readServerInfo(reviewDir)?.pid === child.pid) {
      const info = await findServer(reviewDir);
      if (info) return info;
    }
    await pause(50);
  }
  // Nobody would find it.
  if (!ended) child.kill();
  const said = readFileSync(logFile, "utf8").trim();
  throw new Error(`the server did not start${said ? `: ${said.split("\n").at(-1)}` : ""}`);
}

/** Runs `work` while no other command starts, replaces or looks for a server to start. */
export async function withLock<T>(reviewDir: string, work: () => Promise<T>): Promise<T> {
  const file = path.join(reviewDir, LOCK_FILE);
  const deadline = Date.now() + 2 * PATIENCE_MS;
  while (!take(file)) {
    if (Date.now() > deadline) throw new Error(`another mex command is starting the server of this review and does not finish (${file})`);
    await pause(50);
  }
  try {
    return await work();
  } finally {
    rmSync(file, { force: true });
  }
}

function take(file: string): boolean {
  // A new review has none yet, and a start that failed meanwhile takes it away.
  mkdirSync(path.dirname(file), { recursive: true });
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  if (!abandoned(file)) return false;
  // Taken away under another name first: if it is not that one any more (another command was faster and holds
  // the lock now), it is put back.
  const aside = `${file}.${process.pid}`;
  try {
    renameSync(file, aside);
    if (abandoned(aside)) rmSync(aside, { force: true });
    else renameSync(aside, file);
  } catch {
    // gone already
  }
  return false; // the next try takes it
}

/** The lock was left by a command that was killed. */
function abandoned(file: string): boolean {
  try {
    const owner = Number(readFileSync(file, "utf8"));
    return owner ? !alive(owner) : Date.now() - statSync(file).mtimeMs > UNSIGNED_LOCK_MS;
  } catch {
    return false; // gone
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

/** Stops the server and waits until its port is free. */
export async function stopServer(server: ServerInfo, replaced = false): Promise<void> {
  await ask(server, "/api/server/stop", { replaced });
  const deadline = Date.now() + PATIENCE_MS;
  while (alive(server.pid)) {
    if (Date.now() > deadline) throw new Error(`the server (process ${server.pid}) does not stop`);
    await pause(20);
  }
}
