import type http from "node:http";

/** The open pages of a review, told of every change (server-sent events). */
export class SseHub {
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

  /** Ends the pages' connections. */
  close() {
    for (const c of this.clients) c.end();
  }

  broadcast(event: string, data: unknown) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(payload);
  }
}
