import type { WebSocket } from "ws";

/** A page that has not answered for this long is gone. */
const PING_MS = 25_000;

/** The open pages of a review, each told of every change over a WebSocket of its own. */
export class Updates {
  private pages = new Map<WebSocket, { answered: boolean }>();
  private ping: NodeJS.Timeout | null = null;

  get size() {
    return this.pages.size;
  }

  add(page: WebSocket) {
    const state = { answered: true };
    this.pages.set(page, state);
    page.on("pong", () => (state.answered = true));
    page.on("close", () => this.remove(page));
    page.on("error", () => page.terminate());
    this.ping ??= setInterval(() => {
      for (const [p, s] of this.pages) {
        if (!s.answered) p.terminate();
        s.answered = false;
        p.ping();
      }
    }, PING_MS);
  }

  private remove(page: WebSocket) {
    this.pages.delete(page);
    if (this.pages.size > 0 || !this.ping) return;
    clearInterval(this.ping);
    this.ping = null;
  }

  broadcast(event: string, data: unknown) {
    const message = JSON.stringify({ event, data });
    for (const page of this.pages.keys()) page.send(message);
  }

  /** Lets the pages go; they connect again on their own. */
  close() {
    for (const page of this.pages.keys()) {
      page.close(1001);
      this.remove(page);
    }
  }
}
