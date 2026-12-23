import http from "node:http";
import type { Duplex } from "node:stream";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { grillTarget, startGrill, type GrillOptions, type GrillStart } from "../hosts/local/store/grill.ts";
import { currentTarget, projectDirOf } from "../hosts/local/store/rounds.ts";
import { reviewTarget } from "../core/round.ts";
import { startReview, type StartOptions, type StartResult } from "../hosts/local/store/startReview.ts";
import { pagesUrl, splitReviewUrl } from "../core/urls.ts";
import { BUILD, BUILD_HEADER, OTHER_BUILD } from "./build.ts";
import { HttpError } from "./comments.ts";
import { fromAnotherSite, json, readJson, serveStatic } from "./http.ts";
import { OpenReview, type Opening } from "./openReview.ts";
import type { OpenedBy } from "../hosts/local/store/reviewState.ts";
import { watchDecisions } from "./watchDecisions.ts";
import { placeOf, readServerInfo, urlOf, writeServerInfo, type ServerInfo, type ServerStatus } from "./serverInfo.ts";

export { AGENTS } from "./agents.ts";
export type { OpenedBy };

export interface ServerOptions {
  /** The directory with the reviews of a project, `<project>/.mex/reviews`. */
  reviewsDir: string;
  /** The port to listen on. Absent: the one the last server had, else a random free one. */
  port?: number;
  /** Interface to listen on; `0.0.0.0` makes the server reachable from outside a container. */
  host: string;
  /** Directory with the prebuilt UI (index.html + assets). */
  uiDir: string;
  /** A review nobody uses for this long is closed, and the server stops when none has been used for it. 0 disables. */
  idleTimeoutMs: number;
}

/** `POST /api/reviews`: starts a round (`mex start`) and opens the review; `openedBy`: for this agent. */
export type StartReviewRequest = Omit<StartOptions, "projectDir"> & { openedBy?: OpenedBy };
/** `POST /api/grills` */
export type StartGrillRequest = Omit<GrillOptions, "projectDir"> & { openedBy?: OpenedBy };
/** What was started, and the name of its review. */
export type Started<T> = T & { review: string };

export function defaultUiDir(): string {
  // dist/cli.js -> dist/ui ; src/server/index.ts -> dist/ui
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, here.endsWith("dist") ? "ui" : "../../dist/ui");
}

/** Starts the server of a project. There is one at a time: whoever calls this has made sure of it (cli/server.ts). */
export async function startServer(opts: ServerOptions): Promise<ProjectServer> {
  const server = new ProjectServer(opts);
  await server.listen();
  return server;
}

/**
 * The server of a project: all its reviews, each opened when it is first
 * asked for, and the UI. Whatever is written to a review while it runs is
 * written by it.
 */
export class ProjectServer {
  info!: ServerInfo;
  private opts: ServerOptions;
  private reviewsDir: string;
  private reviews = new Map<string, { review: OpenReview; usedAt: number }>();
  /** The reviews whose files are being made or removed: what asks for one waits. */
  private busy = new Map<string, Promise<unknown>>();
  /**
   * Any website may open a WebSocket to localhost, and not every browser says
   * where one comes from. So a page has to show this, which it reads from
   * `/api/server`: another site cannot read an answer of ours.
   */
  private token = randomBytes(16).toString("hex");
  private sockets = new WebSocketServer({ noServer: true });
  private http: http.Server;
  private usedAt = Date.now();

  constructor(opts: ServerOptions) {
    this.opts = opts;
    this.reviewsDir = placeOf(opts.reviewsDir);
    this.http = http.createServer((req, res) => void this.answer(req, res));
    this.http.on("upgrade", (req, socket, head) => void this.connect(req, socket, head));
  }

  async listen() {
    const last = readServerInfo(this.reviewsDir)?.port;
    const wanted = this.opts.port ?? last ?? 0;
    try {
      await this.listenOn(wanted);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
      // Only a remembered port gives way: one that was asked for is where somebody will look.
      if (this.opts.port) throw new Error(`port ${wanted} is taken by another program`);
      await this.listenOn(0);
    }
    const { port } = this.http.address() as { port: number };
    this.info = { port, host: this.opts.host, pid: process.pid, url: urlOf(this.opts.host, port), build: BUILD };
    writeServerInfo(this.reviewsDir, this.info);
    watchDecisions(projectDirOf(path.join(this.reviewsDir, "any")), () => {
      for (const { review } of this.reviews.values()) review.decisionsChanged();
    });
    process.on("SIGTERM", () => this.stop());
    process.on("SIGINT", () => this.stop());
    const { idleTimeoutMs } = this.opts;
    if (idleTimeoutMs > 0) setInterval(() => this.closeUnused(idleTimeoutMs), Math.min(30_000, idleTimeoutMs / 4)).unref();
  }

  private listenOn(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.http.once("error", reject);
      this.http.listen(port, this.opts.host, () => {
        this.http.off("error", reject);
        resolve();
      });
    });
  }

  /** Opens the review; `by`: somebody asks for it, as opposed to a page or a command that goes on with it. */
  async open(name: string, by?: Opening): Promise<OpenReview> {
    while (this.busy.has(name)) await this.busy.get(name);
    let entry = this.reviews.get(name);
    if (entry) {
      if (by) entry.review.open(by);
    } else {
      const reviewDir = path.join(this.reviewsDir, name);
      if (path.basename(name) !== name || /^\.*$/.test(name) || !existsSync(reviewDir)) throw new HttpError(404, `no review ${name}`);
      entry = { review: new OpenReview({ reviewDir, openedBy: by }), usedAt: Date.now() };
      this.reviews.set(name, entry);
    }
    if (by) entry.usedAt = this.usedAt = Date.now();
    return entry.review;
  }

  private close(name: string) {
    this.reviews.get(name)?.review.close();
    this.reviews.delete(name);
  }

  /** Runs `make`, which writes the files of review `name`; with `fresh` they are removed first, so the review is closed. */
  private async exclusive<T>(name: string, fresh: boolean | undefined, make: () => Promise<T>): Promise<T> {
    while (this.busy.has(name)) await this.busy.get(name);
    if (fresh) this.close(name);
    const work = make().catch((err) => {
      throw new HttpError(409, (err as Error).message);
    });
    this.busy.set(name, work.catch(() => {}));
    try {
      return await work;
    } finally {
      this.busy.delete(name);
    }
  }

  private projectDir(): string {
    const dir = projectDirOf(path.join(this.reviewsDir, "any"));
    if (!dir) throw new HttpError(409, `${this.reviewsDir} is not in a project`);
    return dir;
  }

  private async startReview({ openedBy, ...start }: StartReviewRequest): Promise<Started<StartResult>> {
    const projectDir = this.projectDir();
    const current = start.reuse ? currentTarget(projectDir) : null;
    const review = current ? path.basename(current) : reviewTarget(start);
    const result = await this.exclusive(review, start.fresh, () => startReview({ ...start, projectDir, target: start.reuse ? review : start.target }));
    this.reviews.get(review)?.review.roundStarted();
    // Without `--serve` too: a finished review is not finished any more.
    await this.open(review, { ...openedBy, unchanged: result.unchanged });
    return { ...result, review };
  }

  private async startGrill({ openedBy, ...start }: StartGrillRequest): Promise<Started<GrillStart>> {
    const review = grillTarget(start);
    const result = await this.exclusive(review, start.fresh, () => startGrill({ ...start, projectDir: this.projectDir() }));
    await this.open(review, openedBy ?? {});
    return { ...result, review };
  }

  private status(): ServerStatus {
    return {
      reviewsDir: this.reviewsDir,
      build: BUILD,
      token: this.token,
      reviews: [...this.reviews].map(([name, { review }]) => ({ name, finished: review.finished(), inUse: review.inUse() })),
    };
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = `${req.method} ${url.pathname}`;
      if (req.method !== "GET" && req.method !== "HEAD" && fromAnotherSite(req)) throw new HttpError(403, "not from this page");
      if (url.pathname === "/") return this.redirect(res, url.search);
      if (route === "GET /api/server") return json(res, this.status());
      if (route === "POST /api/server/stop") {
        const open = this.status().reviews.filter((r) => !r.finished && r.inUse).map((r) => r.name);
        const { replaced } = await readJson<{ replaced?: boolean }>(req);
        res.on("finish", () => this.stop(replaced));
        return json(res, { open });
      }
      const build = req.headers[BUILD_HEADER]; // of a command; a page has none
      if (build && build !== BUILD) throw new HttpError(409, OTHER_BUILD);
      if (build) this.usedAt = Date.now();
      if (route === "POST /api/reviews") return json(res, await this.startReview(await readJson(req)));
      if (route === "POST /api/grills") return json(res, await this.startGrill(await readJson(req)));
      if (!url.pathname.startsWith("/api/")) return await serveStatic(this.opts.uiDir, url.pathname, res);
      const to = splitReviewUrl("/api/reviews/", url.pathname);
      if (!to) return json(res, { error: "not found" }, 404);
      const review = await this.open(to.review);
      // The agent works on it, with or without a page open.
      if (build) this.reviews.get(to.review)!.usedAt = Date.now();
      if ((await review.handle(req, res, url, to.rest)) === false) json(res, { error: "not found" }, 404);
    } catch (err) {
      if (err instanceof HttpError) return json(res, { error: err.message }, err.status);
      console.error(err);
      if (res.headersSent) return void res.destroy();
      json(res, { error: String(err) }, 500);
    }
  }

  /** The bare address: the review started last, else one that is open. */
  private redirect(res: http.ServerResponse, search: string) {
    const projectDir = projectDirOf(path.join(this.reviewsDir, "any"));
    const current = projectDir && currentTarget(projectDir);
    const name = current ? path.basename(current) : [...this.reviews.keys()].at(-1);
    if (!name) return void res.writeHead(404, { "Content-Type": "text/plain" }).end("No review has been started in this project.");
    res.writeHead(302, { Location: `${pagesUrl(name)}/${search}`, "Cache-Control": "no-store" }).end();
  }

  /** A page connects to hear of the changes of its review. */
  private async connect(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const to = splitReviewUrl("/api/reviews/", url.pathname);
      if (to?.rest !== "/updates") return refuse("404 Not Found");
      if (fromAnotherSite(req) || url.searchParams.get("token") !== this.token) return refuse("403 Forbidden");
      const review = await this.open(to.review);
      this.sockets.handleUpgrade(req, socket, head, (page) => review.connect(page));
    } catch (err) {
      refuse(err instanceof HttpError ? "404 Not Found" : "500 Internal Server Error");
    }
  }

  private closeUnused(timeoutMs: number) {
    const now = Date.now();
    for (const [name, entry] of this.reviews) {
      if (entry.review.inUse()) entry.usedAt = this.usedAt = now;
      // Its sessions and watches are not kept for nothing. It opens again when somebody asks for it.
      else if (now - entry.usedAt > timeoutMs) this.close(name);
    }
    if (now - this.usedAt <= timeoutMs || this.busy.size > 0) return;
    console.error("mex: no review was used for a while, shutting down");
    this.stop();
  }

  /** `replaced`: by a server of another build, at once. To the commands that wait it is as if this one had died. */
  stop(replaced = false) {
    for (const name of [...this.reviews.keys()]) this.close(name);
    if (!replaced) writeServerInfo(this.reviewsDir, { ...this.info, stopped: true });
    // The answers to the commands that were waiting, and the goodbyes to the pages, go out first.
    this.http.close();
    this.http.closeIdleConnections();
    setTimeout(() => process.exit(0), 100);
  }
}
