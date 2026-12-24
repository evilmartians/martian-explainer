import http from "node:http";
import type { Duplex } from "node:stream";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { grillTarget, startGrill, type GrillOptions, type GrillStart } from "../hosts/local/store/grill.ts";
import { listRounds, projectDirOf, removeServerFiles } from "../hosts/local/store/rounds.ts";
import { reviewTarget } from "../core/round.ts";
import { startReview, type StartOptions, type StartResult } from "../hosts/local/store/startReview.ts";
import { pagesUrl, splitReviewUrl } from "../core/urls.ts";
import { BUILD, BUILD_HEADER, OTHER_BUILD } from "./build.ts";
import { HttpError } from "./comments.ts";
import { fromAnotherSite, json, knownHost, readJson, serveStatic } from "./http.ts";
import { OpenReview, type Opening } from "./openReview.ts";
import type { OpenedBy } from "../hosts/local/store/reviewState.ts";
import { watchDecisions } from "./watchDecisions.ts";
import { placeOf, readServerInfo, urlOf, writeServerInfo, type ServerInfo, type ServerStatus } from "./serverInfo.ts";

export { AGENTS } from "./agents.ts";
export type { OpenedBy };

export interface ServerOptions {
  /** The directory of the review (or the grill), `<project>/.mex/reviews/<name>`. */
  reviewDir: string;
  /** The port to listen on. Absent: the one the last server had, else a random free one. */
  port?: number;
  /** Interface to listen on; `0.0.0.0` makes the server reachable from outside a container. */
  host: string;
  /** Directory with the prebuilt UI (index.html + assets). */
  uiDir: string;
  /** The server stops when nobody has used the review for this long. 0 disables. */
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

/** Starts the server of a review. There is one at a time: whoever calls this has made sure of it (cli/server.ts). */
export async function startServer(opts: ServerOptions): Promise<ReviewServer> {
  const server = new ReviewServer(opts);
  await server.listen();
  return server;
}

/**
 * The server of one review, or of one grill, and the UI. Whatever is written
 * to the review while it runs is written by it.
 */
export class ReviewServer {
  info!: ServerInfo;
  private opts: ServerOptions;
  private dir: string;
  private name: string;
  /** Opened when it is first asked for: a new one has to be started before it is known what it is. */
  private review: OpenReview | null = null;
  /** The review's files are being made or removed: what asks for it waits. */
  private busy: Promise<unknown> | null = null;
  /**
   * Any website may open a WebSocket to localhost, and not every browser says
   * where one comes from. So a page has to show this, which it reads from
   * `/api/server`: another site cannot read an answer of ours.
   */
  private token = randomBytes(16).toString("hex");
  /** The names it answers to besides `localhost` and addresses (see `knownHost`). */
  private hosts: string[];
  private sockets = new WebSocketServer({ noServer: true });
  private http: http.Server;
  private usedAt = Date.now();

  constructor(opts: ServerOptions) {
    this.opts = opts;
    this.hosts = [opts.host, ...(process.env.MEX_ALLOWED_HOSTS ?? "").split(",")].map((name) => name.trim().toLowerCase()).filter(Boolean);
    this.dir = placeOf(opts.reviewDir);
    this.name = path.basename(this.dir);
    this.http = http.createServer((req, res) => void this.answer(req, res));
    this.http.on("upgrade", (req, socket, head) => void this.connect(req, socket, head));
  }

  async listen() {
    const last = readServerInfo(this.dir)?.port;
    const wanted = this.opts.port ?? last ?? 0;
    try {
      await this.listenOn(wanted);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
      // Only a remembered port gives way: one that was asked for is where somebody will look.
      if (this.opts.port) await this.takeOver(wanted);
      else await this.listenOn(0);
    }
    const { port } = this.http.address() as { port: number };
    this.info = { port, host: this.opts.host, pid: process.pid, url: urlOf(this.opts.host, port), build: BUILD };
    writeServerInfo(this.dir, this.info);
    watchDecisions(projectDirOf(this.dir), () => this.review?.decisionsChanged());
    process.on("SIGTERM", () => this.stop());
    process.on("SIGINT", () => this.stop());
    const { idleTimeoutMs } = this.opts;
    if (idleTimeoutMs > 0) setInterval(() => this.stopUnused(idleTimeoutMs), Math.min(30_000, idleTimeoutMs / 4)).unref();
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

  /**
   * With a fixed port (`MEX_PORT` in a container) the reviews take turns on it:
   * the server of one that is over, and whose end the agent has got, makes
   * place for the next.
   */
  private async takeOver(port: number) {
    const url = urlOf(this.opts.host, port);
    const other = await fetch(`${url}api/server`, { signal: AbortSignal.timeout(2_000) })
      .then((res) => res.json() as Promise<Partial<ServerStatus>>)
      .catch(() => null);
    if (!other?.reviewDir) throw new Error(`port ${port} is taken by another program`);
    const name = path.basename(other.reviewDir);
    if (!other.finishTaken) throw new Error(`port ${port} is taken by the review ${name}: finish it, or stop its server with \`mex stop --review ${name}\``);
    await fetch(`${url}api/server/stop`, { method: "POST", body: "{}", signal: AbortSignal.timeout(2_000) });
    for (const end = Date.now() + 5_000; ; await new Promise((resolve) => setTimeout(resolve, 50))) {
      try {
        return await this.listenOn(port);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE" || Date.now() > end) throw err;
      }
    }
  }

  /** The review, opened; `by`: somebody asks for it, as opposed to a page or a command that goes on with it. */
  async open(by?: Opening): Promise<OpenReview> {
    while (this.busy) await this.busy;
    if (this.review) {
      if (by) this.review.open(by);
    } else {
      if (listRounds(this.dir).length === 0) throw new HttpError(404, `no review ${this.name}`);
      this.review = new OpenReview({ reviewDir: this.dir, openedBy: by });
    }
    if (by) this.usedAt = Date.now();
    return this.review;
  }

  private close() {
    this.review?.close();
    this.review = null;
  }

  /** Runs `make`, which writes the files of the review; with `fresh` they are removed first, so it is closed. */
  private async exclusive<T>(name: string, fresh: boolean | undefined, make: () => Promise<T>): Promise<T> {
    if (name !== this.name) throw new HttpError(404, `no review ${name} here`);
    while (this.busy) await this.busy;
    const wasOpen = !!this.review;
    if (fresh) this.close();
    const work = make().catch((err) => {
      // A server that was started for this alone is of no use; one with a review that is still there is.
      if (!wasOpen || listRounds(this.dir).length === 0) this.stop();
      throw new HttpError(409, (err as Error).message);
    });
    this.busy = work.catch(() => {});
    try {
      return await work;
    } finally {
      this.busy = null;
    }
  }

  private projectDir(): string {
    const dir = projectDirOf(this.dir);
    if (!dir) throw new HttpError(409, `${this.dir} is not in a project`);
    return dir;
  }

  private async startReview({ openedBy, ...start }: StartReviewRequest): Promise<Started<StartResult>> {
    const result = await this.exclusive(reviewTarget(start), start.fresh, () => startReview({ ...start, projectDir: this.projectDir() }));
    this.review?.roundStarted();
    // Without `--serve` too: a finished review is not finished any more.
    await this.open({ ...openedBy, unchanged: result.unchanged });
    return { ...result, review: this.name };
  }

  private async startGrill({ openedBy, ...start }: StartGrillRequest): Promise<Started<GrillStart>> {
    const result = await this.exclusive(grillTarget(start), start.fresh, () => startGrill({ ...start, projectDir: this.projectDir() }));
    // Saved as it was: a finish that no agent has heard of is still to be acted on, as in a review with no changes.
    await this.open({ ...openedBy, unchanged: result.reopened });
    return { ...result, review: this.name };
  }

  private status(): ServerStatus {
    return { reviewDir: this.dir, build: BUILD, token: this.token, finished: !!this.review?.finished(), finishTaken: !!this.review?.finishTaken() };
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      if (!knownHost(req.headers.host, this.hosts)) throw new HttpError(403, `mex does not answer to the name ${req.headers.host}. If it is yours, put it into MEX_ALLOWED_HOSTS and start the server again.`);
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = `${req.method} ${url.pathname}`;
      if (req.method !== "GET" && req.method !== "HEAD" && fromAnotherSite(req)) throw new HttpError(403, "not from this page");
      if (url.pathname === "/") return this.redirect(res, url.search);
      if (route === "GET /api/server") return json(res, this.status());
      if (route === "POST /api/server/stop") {
        const { replaced } = await readJson<{ replaced?: boolean }>(req);
        res.on("finish", () => this.stop(replaced));
        return json(res, { ok: true });
      }
      const build = req.headers[BUILD_HEADER]; // of a command; a page has none
      if (build && build !== BUILD) throw new HttpError(409, OTHER_BUILD);
      // The agent works on the review, with or without a page open.
      if (build) this.usedAt = Date.now();
      if (route === "POST /api/reviews") return json(res, await this.startReview(await readJson(req)));
      if (route === "POST /api/grills") return json(res, await this.startGrill(await readJson(req)));
      if (!url.pathname.startsWith("/api/")) return await serveStatic(this.opts.uiDir, url.pathname, res);
      const to = splitReviewUrl("/api/reviews/", url.pathname);
      if (!to) return json(res, { error: "not found" }, 404);
      const review = await this.named(to.review);
      if ((await review.handle(req, res, url, to.rest)) === false) json(res, { error: "not found" }, 404);
    } catch (err) {
      if (err instanceof HttpError) return json(res, { error: err.message }, err.status);
      console.error(err);
      if (res.headersSent) return void res.destroy();
      json(res, { error: String(err) }, 500);
    }
  }

  /** The review an address names: this one, or none. The port may have been another review's before. */
  private named(name: string): Promise<OpenReview> {
    if (name !== this.name) throw new HttpError(404, `no review ${name} here`);
    return this.open();
  }

  /** The bare address leads to the review. */
  private redirect(res: http.ServerResponse, search: string) {
    if (listRounds(this.dir).length === 0) return void res.writeHead(404, { "Content-Type": "text/plain" }).end("The review has not been started yet.");
    res.writeHead(302, { Location: `${pagesUrl(this.name)}/${search}`, "Cache-Control": "no-store" }).end();
  }

  /** A page connects to hear of the changes of the review. */
  private async connect(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const to = splitReviewUrl("/api/reviews/", url.pathname);
      if (to?.rest !== "/updates") return refuse("404 Not Found");
      if (!knownHost(req.headers.host, this.hosts) || fromAnotherSite(req) || url.searchParams.get("token") !== this.token) return refuse("403 Forbidden");
      const review = await this.named(to.review);
      this.sockets.handleUpgrade(req, socket, head, (page) => review.connect(page));
    } catch (err) {
      refuse(err instanceof HttpError ? "404 Not Found" : "500 Internal Server Error");
    }
  }

  private stopUnused(timeoutMs: number) {
    const now = Date.now();
    if (this.busy || this.review?.inUse()) this.usedAt = now;
    if (now - this.usedAt <= timeoutMs) return;
    console.error("mex: the review was not used for a while, shutting down");
    this.stop();
  }

  /** `replaced`: by a server of another build, at once. To the commands that wait it is as if this one had died. */
  stop(replaced = false) {
    this.close();
    // The directory was removed and made again, and has another server by now.
    const mine = readServerInfo(this.dir)?.pid === process.pid;
    // Of a review that could not be started nothing is left.
    if (mine && listRounds(this.dir).length === 0) removeServerFiles(this.dir);
    else if (mine && !replaced) writeServerInfo(this.dir, { ...this.info, stopped: true });
    // The answers to the commands that were waiting, and the goodbyes to the pages, go out first.
    this.http.close();
    this.http.closeIdleConnections();
    setTimeout(() => process.exit(0), 100);
  }
}
