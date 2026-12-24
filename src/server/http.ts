// What the routes of the server have in common: reading a request and answering it.

import type http from "node:http";
import { isIP } from "node:net";
import { createReadStream, existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "./comments.ts";

export function json(res: http.ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

/**
 * Whether a page of another site made the browser send this: any website may send requests to localhost. The
 * browser says where a request comes from; the CLI, which is not one, says nothing. (`Origin` and `Host` are
 * not compared: behind a forwarded port they differ for our own page too.) A site that points its own name at
 * this machine is not another one to the browser: see `knownHost`.
 */
export function fromAnotherSite(req: http.IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"];
  return site !== undefined && site !== "same-origin" && site !== "none";
}

/**
 * Whether the server was asked for by a name that is its own: `localhost`, an address, or one of `names`. Any
 * other may belong to a website that has pointed it at this machine (DNS rebinding): to the browser its page
 * and ours are then one site, and it could read the review and finish it with a note for the agent.
 */
export function knownHost(host: string | undefined, names: string[]): boolean {
  if (!host) return true; // not a browser
  // Without the port. An IPv6 address is in brackets.
  const name = host.replace(/:\d*$/, "").replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "").toLowerCase();
  return name === "localhost" || name.endsWith(".localhost") || isIP(name) !== 0 || names.includes(name);
}

export function requireText(text: unknown): string {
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

export async function serveStatic(uiDir: string, pathname: string, res: http.ServerResponse) {
  let file = path.join(uiDir, path.normalize(pathname));
  if (!file.startsWith(uiDir) || !existsSync(file) || !path.extname(file)) {
    file = path.join(uiDir, "index.html"); // SPA fallback
  }
  if (!existsSync(file)) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(`UI not built: ${uiDir} is missing. Run \`pnpm run build\` in the mex checkout.`);
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" });
  res.end(await readFile(file));
}

export async function serveMedia(mediaDir: string, name: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const file = path.join(mediaDir, path.normalize(name));
  const info = file.startsWith(mediaDir + path.sep) ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) return json(res, { error: "no such media file" }, 404);
  const headers = {
    "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    // An SVG opened by its URL is a document: no script in it runs on this origin.
    "Content-Security-Policy": "sandbox",
    "X-Content-Type-Options": "nosniff",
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
