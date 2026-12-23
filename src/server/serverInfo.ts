import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectDirOf } from "../hosts/local/store/rounds.ts";

/** `server.json` in the reviews' directory: how the `mex` commands find the project's server. */
export interface ServerInfo {
  /** Taken again by the next server, so that an open page finds it. */
  port: number;
  host: string;
  pid: number;
  url: string;
  /** See build.ts. */
  build: string;
  /** It was stopped or had nothing to do, as opposed to having died: only `mex start` and `mex serve` start another one. */
  stopped?: boolean;
}

export const SERVER_INFO_FILE = "server.json";

export function readServerInfo(reviewsDir: string): ServerInfo | null {
  try {
    const info = JSON.parse(readFileSync(path.join(reviewsDir, SERVER_INFO_FILE), "utf8")) as ServerInfo;
    return typeof info?.url === "string" && typeof info.port === "number" ? info : null;
  } catch {
    return null; // none yet, or a damaged one: a new server writes it anew
  }
}

export function writeServerInfo(reviewsDir: string, info: ServerInfo) {
  const file = path.join(reviewsDir, SERVER_INFO_FILE);
  writeFileSync(`${file}.tmp`, JSON.stringify(info, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
}

/**
 * The one path of a reviews' directory, which tells whose server it is. The
 * project is where `.mex` is, not where a link in its place leads: a `.mex`
 * kept elsewhere still belongs to the project that links to it.
 */
export function placeOf(reviewsDir: string): string {
  const real = realpathSync(reviewsDir);
  const project = projectDirOf(path.join(reviewsDir, "any"));
  if (!project) return real; // a folder of fixtures
  const place = path.join(realpathSync(project), path.relative(project, path.resolve(reviewsDir)));
  const owner = projectDirOf(path.join(real, "any"));
  if (place !== real && owner && existsSync(path.join(owner, ".git"))) throw new Error(`the reviews of this project are a link to those of ${owner}: each checkout needs a .mex of its own`);
  return place;
}

/** Where a server that listens on `host` is reached from this machine. */
export function urlOf(host: string, port: number): string {
  if (["127.0.0.1", "::1", "0.0.0.0", "::", ""].includes(host)) return `http://localhost:${port}/`;
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}/`;
}

/** `GET /api/server` */
export interface ServerStatus {
  /** Whose reviews it has: another program, or another project's server, may answer on the port. */
  reviewsDir: string;
  /** A page of another build loads itself anew. */
  build: string;
  /** What a page shows to get the updates (see `ProjectServer`). */
  token: string;
  /** The reviews that are open. */
  reviews: Array<{ name: string; finished: boolean; inUse?: string }>;
}
