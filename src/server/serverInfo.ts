import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { projectDirOf } from "../hosts/local/store/rounds.ts";
import { saveJson } from "../hosts/local/store/save.ts";

/** `server.json` in the directory of a review (or a grill): how the `mex` commands find its server. */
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

export function readServerInfo(reviewDir: string): ServerInfo | null {
  try {
    const info = JSON.parse(readFileSync(path.join(reviewDir, SERVER_INFO_FILE), "utf8")) as ServerInfo;
    return typeof info?.url === "string" && typeof info.port === "number" ? info : null;
  } catch {
    return null; // none yet, or a damaged one: a new server writes it anew
  }
}

export function writeServerInfo(reviewDir: string, info: ServerInfo) {
  saveJson(path.join(reviewDir, SERVER_INFO_FILE), info);
}

/**
 * The one path of a review's directory, which tells whose server it is. The
 * project is where `.mex` is, not where a link in its place leads: a `.mex`
 * kept elsewhere still belongs to the project that links to it.
 */
export function placeOf(reviewDir: string): string {
  const real = realpathSync(reviewDir);
  const project = projectDirOf(reviewDir);
  if (!project) return real; // a folder of fixtures
  const place = path.join(realpathSync(project), path.relative(project, path.resolve(reviewDir)));
  const owner = projectDirOf(real);
  if (place !== real && owner && existsSync(path.join(owner, ".git"))) throw new Error(`the reviews of this project are a link to those of ${owner}: each checkout needs a .mex of its own`);
  return place;
}

/** Where a server that listens on `host` is reached from this machine. */
export function urlOf(host: string, port: number): string {
  if (["localhost", "127.0.0.1", "::1", "0.0.0.0", "::", ""].includes(host)) return `http://localhost:${port}/`;
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}/`;
}

/** `GET /api/server` */
export interface ServerStatus {
  /** Which review it has: another program, or another review's server, may answer on the port. */
  reviewDir: string;
  /** A page of another build loads itself anew. */
  build: string;
  /** What a page shows to get the updates (see `ReviewServer`). */
  token: string;
  finished: boolean;
  /** The agent has got the end of the review: nobody needs this server any more. */
  finishTaken: boolean;
}
