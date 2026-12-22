import http from "node:http";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pagesUrl, splitReviewUrl } from "../core/urls.ts";
import { HttpError } from "./comments.ts";
import { fromAnotherSite, json, serveStatic } from "./http.ts";
import { OpenReview, type OpenReviewOptions } from "./openReview.ts";
import { SERVER_INFO_FILE, type ServerInfo } from "./serverInfo.ts";

export { AGENTS } from "./agents.ts";
export type { OpenedBy } from "./reviewState.ts";
export { SERVER_INFO_FILE, type ServerInfo };

export interface ServerOptions extends Omit<OpenReviewOptions, "onAbandoned"> {
  /** 0 = random free port. */
  port: number;
  /** Interface to listen on; `0.0.0.0` makes the server reachable from outside a container. */
  host: string;
  /** Directory with the prebuilt UI (index.html + assets). */
  uiDir: string;
  /** Exit when nobody has the page open for this long. 0 disables. */
  idleTimeoutMs: number;
}

export function defaultUiDir(): string {
  // dist/cli.js -> dist/ui ; src/server/index.ts -> dist/ui
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, here.endsWith("dist") ? "ui" : "../../dist/ui");
}

/** Serves one review: its routes and the UI. */
export async function startServer(opts: ServerOptions): Promise<ServerInfo> {
  const review = new OpenReview({ ...opts, onAbandoned: () => void shutdown() });

  const name = path.basename(path.resolve(opts.reviewDir));

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method !== "GET" && req.method !== "HEAD" && fromAnotherSite(req)) throw new HttpError(403, "not from this page");
      if (url.pathname === "/") return void res.writeHead(302, { Location: `${pagesUrl(name)}/${url.search}`, "Cache-Control": "no-store" }).end();
      if (!url.pathname.startsWith("/api/")) return await serveStatic(opts.uiDir, url.pathname, res);
      const to = splitReviewUrl("/api/reviews/", url.pathname);
      if (to && to.review !== name) throw new HttpError(404, `no review ${to.review}`);
      if (!to || (await review.handle(req, res, url, to.rest)) === false) json(res, { error: "not found" }, 404);
    } catch (err) {
      if (err instanceof HttpError) return json(res, { error: err.message }, err.status);
      console.error(err);
      json(res, { error: String(err) }, 500);
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port, opts.host, resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port;
  const info: ServerInfo = { port, pid: process.pid, url: `http://localhost:${port}/` };
  await writeFile(path.join(opts.reviewDir, SERVER_INFO_FILE), JSON.stringify(info, null, 2) + "\n");

  const shutdown = async () => {
    review.close();
    await rm(path.join(opts.reviewDir, SERVER_INFO_FILE), { force: true });
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  if (opts.idleTimeoutMs > 0) {
    let idleSince = Date.now();
    setInterval(() => {
      if (review.inUse()) idleSince = Date.now();
      else if (Date.now() - idleSince > opts.idleTimeoutMs) {
        console.error("mex: no open pages for a while, shutting down");
        void shutdown();
      }
    }, 30_000).unref();
  }
  return info;
}
