// One connection per tab, over a WebSocket: browsers allow only about six
// ordinary ones to a server, which all its reviews share. The server sends
// `reload` when the review directory changes, `threads` when comment threads
// change, `viewed` when files are marked as viewed, `decisions` when the
// decision log changes, `draft` (with the text so far) while an answer is being
// written and `slices` when the slices are named or one of them is written
// further.

import { createEffect, createSignal, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { ServerStatus } from "../server/serverInfo.ts";
import { endpoint } from "./address.ts";

export type ServerEvent = "reload" | "threads" | "viewed" | "decisions" | "draft" | "slices";
type Listener = (data: unknown) => void;

const listeners = new Map<ServerEvent, Set<Listener>>();
const tell = (event: ServerEvent, data: unknown) => listeners.get(event)?.forEach((l) => l(data));

const [connected, setConnected] = createSignal(true);

/** False while the server is away: it was stopped, or is being started again. */
export const serverConnected = connected;

/** The first wait before connecting again; it doubles up to the longest. */
const RETRY_MS = 500;
const LONGEST_RETRY_MS = 10_000;

/** Settled by the first try to connect: data fetched after it misses no change. */
let settle = () => {};
const tried = new Promise<void>((resolve) => (settle = resolve));

let away = false;

/** The build this page is of (server/build.ts): that of the first server it finds. */
let build: string | undefined;

/** Loads the page of the new build, once no text that was typed would be lost. */
function reload() {
  const typed = [...document.querySelectorAll("textarea")].some((t) => t.value.trim() !== "");
  if (typed) setTimeout(reload, 1_000);
  else location.reload();
}

async function connect(retryMs = RETRY_MS) {
  let opened = false;
  const again = () => {
    settle();
    setConnected(false);
    away = true;
    const wait = opened ? RETRY_MS : retryMs;
    setTimeout(() => void connect(Math.min(wait * 2, LONGEST_RETRY_MS)), wait);
  };
  let status: ServerStatus;
  try {
    const res = await fetch("/api/server");
    if (!res.ok) throw new Error(String(res.status));
    status = await res.json();
  } catch {
    return again();
  }
  if (build !== undefined && build !== status.build) reload();
  build = status.build;
  const url = new URL(endpoint(`updates?token=${status.token}`), location.href);
  url.protocol = url.protocol.replace("http", "ws");
  const socket = new WebSocket(url);
  socket.addEventListener("open", () => {
    opened = true;
    setConnected(true);
    settle();
    // What was told meanwhile was missed: everything is fetched again.
    if (away) for (const event of ["reload", "threads", "viewed", "decisions", "slices"] as const) tell(event, {});
    away = false;
  });
  socket.addEventListener("message", (e: MessageEvent<string>) => {
    const { event, data } = JSON.parse(e.data) as { event: ServerEvent; data: unknown };
    tell(event, data);
  });
  // Also after a connection that failed.
  socket.addEventListener("close", again);
}
void connect();

export function onServerEvent<T = unknown>(event: ServerEvent, listener: (data: T) => void): () => void {
  const all = listeners.get(event) ?? new Set();
  listeners.set(event, all);
  all.add(listener as Listener);
  return () => all.delete(listener as Listener);
}

/**
 * A store mirroring a JSON endpoint, refetched on a server event and when
 * `url` changes. `reconcile` keeps the identity of unchanged objects (arrays
 * of objects matched by `key`, other arrays by position), so components
 * rendered from the data - and any text being typed in them - survive a refetch.
 * `hold(work)` keeps fetched data from being shown until `work` is over, for a
 * request whose response must be handled before the data that reflects it.
 */
export function createLiveStore<T extends object>(url: () => string, event: ServerEvent, key: string) {
  const [data, setData] = createStore<{ value?: T; error?: string }>({});
  let held: Promise<unknown> = Promise.resolve();
  const hold = (work: Promise<unknown>) => {
    held = Promise.allSettled([held, work]);
  };
  // The refetch started last. An earlier one that is answered later holds older data: it is dropped, and whoever
  // waits for it waits for the last one instead, so that "refetched" always means the newest data is shown.
  let last: Promise<void> = Promise.resolve();
  let started = 0;
  const refetch = (): Promise<void> => {
    const target = url();
    const mine = ++started;
    const run = (async (): Promise<void> => {
      try {
        await tried;
        const res = await fetch(target);
        if (!res.ok) throw new Error(`GET ${target}: ${res.status}`);
        const value = (await res.json()) as T;
        await held;
        if (mine !== started) return last;
        if (target !== url()) return; // switched to another round meanwhile
        setData("value", reconcile(value, { key }));
        setData("error", undefined);
      } catch (err) {
        if (mine !== started) return last;
        setData("error", String(err));
      }
    })();
    last = run;
    return run;
  };
  createEffect(() => {
    url();
    void refetch();
  });
  onCleanup(onServerEvent(event, () => void refetch()));
  return { get: () => data.value, error: () => data.error, refetch, hold };
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `${res.status}`);
  return res.json();
}
