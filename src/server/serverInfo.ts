import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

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
