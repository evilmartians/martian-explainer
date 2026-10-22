// One SSE connection per tab. The server sends `reload` when the review
// directory changes and `threads` when comment threads change.

import { createSignal } from "solid-js";

const source = new EventSource("/api/updates");

const [connected, setConnected] = createSignal(true);
source.addEventListener("hello", () => setConnected(true));
source.addEventListener("error", () => setConnected(false));

/** False once the server has gone away (review finished or idle shutdown). */
export const serverConnected = connected;

export function onServerEvent(event: "reload" | "threads", listener: () => void): () => void {
  source.addEventListener(event, listener);
  return () => source.removeEventListener(event, listener);
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `${res.status}`);
  return res.json();
}
