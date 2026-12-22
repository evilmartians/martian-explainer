// One SSE connection per tab. The server sends `reload` when the review
// directory changes, `threads` when comment threads change, `viewed` when
// files are marked as viewed, `decisions` when the decision log changes,
// `draft` (with the text so far) while an answer is being written and
// `slices` when the slices are named or one of them is written further.

import { createEffect, createSignal, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { endpoint } from "./address.ts";

const source = new EventSource(endpoint("updates"));

const [connected, setConnected] = createSignal(true);
source.addEventListener("hello", () => setConnected(true));
source.addEventListener("error", () => setConnected(false));

export type ServerEvent = "reload" | "threads" | "viewed" | "decisions" | "draft" | "slices";

/** False once the server has gone away (review finished or idle shutdown). */
export const serverConnected = connected;

export function onServerEvent(event: ServerEvent, listener: (e: MessageEvent<string>) => void): () => void {
  source.addEventListener(event, listener);
  return () => source.removeEventListener(event, listener);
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
