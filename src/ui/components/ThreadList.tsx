// Every comment thread of the shown round in one place: a popup in the header
// with one line or two per thread, grouped by the aspect or the file they are
// on, and the same threads in full inside the
// "Finish review" dialog. Clicking a thread focuses it where it was left
// (see threadFocus.ts), which may take the reader to another page.

import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { Review, Thread } from "../../core/types.ts";
import { describeAnchor, lineLabel } from "../../core/anchor.ts";
import { useComments } from "../comments.tsx";
import { useReview } from "../review.tsx";
import { canLocate, threadPlace, useThreadFocus } from "../threadFocus.ts";
import { CommentThread } from "./CommentThread.tsx";
import { messageSummary } from "./TextComments.tsx";

const waiting = (t: Thread) => t.messages.at(-1)?.author === "user";

const GONE = "What this conversation was started on is no longer part of the review.";

/** Threads on one aspect's text or on one file. */
interface Group {
  key: string;
  /** The aspect's question or the file's path. */
  title: string;
  code: boolean;
  threads: Thread[];
}

/** After every aspect and file of the review: threads whose aspect or file is no longer in it. */
const GONE_RANK = 2e6;

/**
 * The threads grouped in reading order: the aspects as on the main page, then
 * the files as in the diff, a file's threads by line with those on the whole
 * file first; the threads on an aspect stay in the order they were left.
 */
function groupThreads(threads: Thread[], review: Review | undefined): Group[] {
  const groups = new Map<string, Group & { rank: number }>();
  for (const t of threads) {
    const a = t.anchor;
    const key = a.kind === "text" ? `aspect:${a.aspect}` : `file:${a.file}`;
    let group = groups.get(key);
    if (!group) {
      const i = a.kind === "text" ? (review?.aspects.findIndex((x) => x.id === a.aspect) ?? -1) : (review?.diff.findIndex((f) => f.path === a.file) ?? -1);
      const title = a.kind === "text" ? (review?.aspects[i]?.question ?? describeAnchor(a)) : a.file;
      group = { key, title, code: a.kind !== "text", rank: i < 0 ? GONE_RANK : a.kind === "text" ? i : 1e6 + i, threads: [] };
      groups.set(key, group);
    }
    group.threads.push(t);
  }
  const line = (t: Thread) => (t.anchor.kind === "line" ? t.anchor.line : 0);
  for (const g of groups.values()) if (g.code) g.threads.sort((x, y) => line(x) - line(y));
  return [...groups.values()].sort((x, y) => x.rank - y.rank);
}

/** What a thread is on within its group: the quoted passage, `Lines 12–15`, `Whole file`. */
function threadLabel(t: Thread): string {
  if (t.anchor.kind === "text") return t.anchor.quote;
  return t.anchor.kind === "file" ? "Whole file" : lineLabel(t.anchor);
}

/** The header's "Conversations" button and its popup listing the threads. Esc or a click outside closes it. */
export function ThreadsMenu() {
  const comments = useComments();
  const review = useReview();
  const focus = useThreadFocus();
  const [open, setOpen] = createSignal(false);
  const threads = () => comments.state()?.threads ?? [];
  const waitingCount = () => threads().filter(waiting).length;
  const groups = createMemo(() => groupThreads(threads(), review()));
  let root: HTMLDivElement | undefined;

  createEffect(() => {
    if (!open()) return;
    const onDown = (e: MouseEvent) => !root?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    onCleanup(() => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    });
  });

  return (
    <div class="threads-menu" ref={root}>
      <button
        class="button threads-menu-button"
        aria-haspopup="true"
        aria-expanded={open()}
        title={waitingCount() > 0 ? `${waitingCount()} waiting for an answer` : "All conversations of this round"}
        onClick={() => setOpen(!open())}
      >
        Conversations
        <span class="count" classList={{ waiting: waitingCount() > 0 }}>
          {threads().length}
        </span>
      </button>
      <Show when={open()}>
        <div class="threads-popup" role="menu" aria-label="Conversations">
          <Show
            when={threads().length > 0}
            fallback={
              <p class="muted threads-empty">
                {comments.readOnly() ? "No conversations were left." : "No conversations yet. Select text in the review or click a line number in the code to start one."}
              </p>
            }
          >
            <For each={groups()}>
              {(g) => (
                <div class="threads-group" role="group" aria-label={g.title}>
                  <div class="threads-group-title" classList={{ code: g.code }}>
                    {g.title}
                  </div>
                  <For each={g.threads}>
                    {(t) => (
                      <button
                        class="threads-item"
                        role="menuitem"
                        disabled={!canLocate(t, review())}
                        title={canLocate(t, review()) ? undefined : GONE}
                        onClick={() => {
                          setOpen(false);
                          focus(t);
                        }}
                      >
                        <span class="threads-item-head">
                          <span class="threads-label" classList={{ quote: t.anchor.kind === "text" }}>
                            {threadLabel(t)}
                          </span>
                          <span class="threads-meta" classList={{ waiting: waiting(t) }}>
                            {messageSummary(t)}
                          </span>
                        </span>
                        <span class="threads-excerpt">{t.messages[0]?.text}</span>
                      </button>
                    )}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/**
 * The threads in full, read-only, each under a line telling where it is.
 * `onShow` runs before a thread is focused in the review (the dialog closes);
 * without it the threads are not of the shown round and are only read.
 */
export function ThreadsInFull(props: { threads: Thread[]; onShow?: () => void }) {
  const review = useReview();
  const focus = useThreadFocus();
  return (
    <div class="threads-full">
      <For each={props.threads}>
        {(t) => (
          <section class="threads-full-item" data-thread-summary={t.id}>
            <div class="threads-item-head">
              <span class="threads-place" classList={{ code: t.anchor.kind !== "text" }}>
                {threadPlace(t, review())}
              </span>
              <Show when={props.onShow}>
                <Show when={canLocate(t, review())} fallback={<span class="threads-meta" title={GONE}>not in the review any more</span>}>
                  <button
                    class="link-button threads-show"
                    onClick={() => {
                      props.onShow?.();
                      focus(t);
                    }}
                  >
                    Show in the review
                  </button>
                </Show>
              </Show>
            </div>
            <Show when={t.anchor.kind === "text" && t.anchor}>{(a) => <blockquote class="quote">{a().quote}</blockquote>}</Show>
            <CommentThread thread={t} readOnly />
          </section>
        )}
      </For>
    </div>
  );
}
