import http from "node:http";
import { watch, existsSync, createReadStream } from "node:fs";
import { readFile, writeFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadReview, projectDirOf } from "../core/review.ts";
import { readSource } from "../core/source.ts";
import { highlightFile } from "../core/highlight.ts";
import { MEDIA_DIR, MEDIA_URL } from "../core/aspect.ts";
import type { Review, Source } from "../core/types.ts";
import { Comments, HttpError } from "./comments.ts";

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
  const comments = new Comments();
  const sse = new SseHub();
  state.onChange(() => sse.broadcast("reload", {}));
  comments.onChange(() => sse.broadcast("threads", {}));

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = `${req.method} ${url.pathname}`;
      const threadMatch = url.pathname.match(/^\/api\/threads\/(\d+)\/(messages|answer)$/);

      if (route === "GET /api/review") return json(res, await state.get());
      if (route === "GET /api/updates") return sse.subscribe(req, res);
      if (route === "GET /api/source") {
        const file = (await state.get()).diff.find((f) => f.path === url.searchParams.get("path"));
        if (!file) return json(res, { error: "not in the diff" }, 404);
        const projectDir = projectDirOf(opts.reviewDir);
        const lines = projectDir ? await readSource(projectDir, file) : null;
        if (!lines) return json(res, { error: "the file no longer matches the diff" }, 409);
        const html = await highlightFile(file.path, lines);
        return json(res, { lines: lines.map((text, i) => ({ text, html: html[i] })) } satisfies Source);
      }
      if (route === "GET /api/threads") return json(res, comments.state());
      if (route === "POST /api/threads") {
        const body = await readJson<{ anchor: unknown; text: string }>(req);
        return json(res, comments.comment(requireText(body.text), { anchor: body.anchor as any }));
      }
      if (req.method === "POST" && threadMatch) {
        const id = Number(threadMatch[1]);
        const body = await readJson<{ text: string }>(req);
        const thread =
          threadMatch[2] === "messages"
            ? comments.comment(requireText(body.text), { threadId: id })
            : comments.answer(id, requireText(body.text));
        return json(res, thread);
      }
      if (route === "POST /api/finish") {
        comments.finish();
        return json(res, { ok: true });
      }
      if (route === "GET /api/wait") {
        const timeout = Number(url.searchParams.get("timeout") ?? 50_000);
        return json(res, await comments.wait(timeout));
      }
      if (req.method === "GET" && url.pathname.startsWith(MEDIA_URL)) {
        const name = decodeURIComponent(url.pathname.slice(MEDIA_URL.length));
        return serveMedia(path.join(opts.reviewDir, MEDIA_DIR), name, req, res);
      }
      if (url.pathname.startsWith("/api/")) return json(res, { error: "not found" }, 404);
      return serveStatic(opts.uiDir, url.pathname, res);
    } catch (err) {
      if (err instanceof HttpError) return json(res, { error: err.message }, err.status);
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

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

function requireText(text: unknown): string {
  if (typeof text !== "string" || !text.trim()) throw new HttpError(400, "text is required");
  return text.trim();
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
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

/** A file the agent saved into the review's media directory. Supports `Range` so videos can seek. */
async function serveMedia(mediaDir: string, name: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const file = path.join(mediaDir, path.normalize(name));
  const info = file.startsWith(mediaDir + path.sep) ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) return json(res, { error: "no such media file" }, 404);
  const headers = {
    "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  };
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (start > end || start >= info.size) {
      res.writeHead(416, { "Content-Range": `bytes */${info.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${info.size}`, "Content-Length": end - start + 1 });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": info.size });
  createReadStream(file).pipe(res);
}
