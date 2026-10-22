import http from "node:http";
import { watch, existsSync } from "node:fs";
import { readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview } from "../core/review.ts";
import type { Review } from "../core/types.ts";

export interface ServerOptions {
  reviewDir: string;
  /** 0 = random free port. */
  port: number;
  /** Directory with the prebuilt UI (index.html + assets). */
  uiDir: string;
  /** Exit when nobody has the page open for this long. 0 disables. */
  idleTimeoutMs: number;
}

/** Written next to the review so the other `mex` commands can find the server. */
export interface ServerInfo {
  port: number;
  pid: number;
  url: string;
}

export const SERVER_INFO_FILE = "server.json";

export function defaultUiDir(): string {
  // dist/cli.js -> dist/ui ; src/server/index.ts -> dist/ui
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, here.endsWith("dist") ? "ui" : "../../dist/ui");
}

export async function startServer(opts: ServerOptions): Promise<ServerInfo> {
  const state = new ReviewState(opts.reviewDir);
  const sse = new SseHub();
  state.onChange(() => sse.broadcast("reload", {}));

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/api/review") {
        return json(res, await state.get());
      }
      if (url.pathname === "/api/updates") {
        return sse.subscribe(req, res);
      }
      if (url.pathname.startsWith("/api/")) {
        return json(res, { error: "not found" }, 404);
      }
      return serveStatic(opts.uiDir, url.pathname, res);
    } catch (err) {
      console.error(err);
      json(res, { error: String(err) }, 500);
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port;
  const info: ServerInfo = { port, pid: process.pid, url: `http://localhost:${port}/` };
  await writeFile(path.join(opts.reviewDir, SERVER_INFO_FILE), JSON.stringify(info, null, 2) + "\n");

  const shutdown = async () => {
    await rm(path.join(opts.reviewDir, SERVER_INFO_FILE), { force: true });
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  if (opts.idleTimeoutMs > 0) {
    let idleSince = Date.now();
    setInterval(() => {
      if (sse.size > 0) idleSince = Date.now();
      else if (Date.now() - idleSince > opts.idleTimeoutMs) {
        console.error("mex: no open pages for a while, shutting down");
        void shutdown();
      }
    }, 30_000).unref();
  }
  return info;
}

/** Caches the parsed review and invalidates it when anything in the directory changes. */
class ReviewState {
  private cached: Promise<Review> | null = null;
  private listeners: Array<() => void> = [];
  private debounce: NodeJS.Timeout | null = null;

  constructor(private dir: string) {
    // Recursive watch is supported on macOS and on Linux since Node 20.
    watch(dir, { recursive: true }, (_event, file) => {
      if (file && file.toString() === SERVER_INFO_FILE) return;
      this.cached = null;
      if (this.debounce) clearTimeout(this.debounce);
      this.debounce = setTimeout(() => this.listeners.forEach((l) => l()), 150);
    });
  }

  get(): Promise<Review> {
    this.cached ??= loadReview(this.dir);
    return this.cached;
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }
}

class SseHub {
  private clients = new Set<http.ServerResponse>();

  get size() {
    return this.clients.size;
  }

  subscribe(req: http.IncomingMessage, res: http.ServerResponse) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write("event: hello\ndata: {}\n\n");
    this.clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  broadcast(event: string, data: unknown) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(payload);
  }
}

function json(res: http.ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

async function serveStatic(uiDir: string, pathname: string, res: http.ServerResponse) {
  let file = path.join(uiDir, path.normalize(pathname));
  if (!file.startsWith(uiDir) || !existsSync(file) || !path.extname(file)) {
    file = path.join(uiDir, "index.html"); // SPA fallback
  }
  if (!existsSync(file)) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(`UI not built: ${uiDir} is missing. Run \`npm run build\` in the mex checkout.`);
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" });
  res.end(await readFile(file));
}
