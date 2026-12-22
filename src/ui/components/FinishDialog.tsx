import { Show, createEffect, createResource, createSignal } from "solid-js";
import type { ThreadsState } from "../../core/types.ts";
import { useComments } from "../comments.tsx";
import { useReview } from "../review.tsx";
import { changeItem, draftNote } from "../finalNote.ts";
import { ThreadsInFull } from "./ThreadList.tsx";
import { ChevronRightIcon, XmarkIcon } from "../icons.tsx";
import { endpoint } from "../address.ts";

// Module-level so that any "Finish review" button can open the one dialog
// rendered by the layout, and a draft survives closing and reopening it.
const [open, setOpen] = createSignal(false);
const [draft, setDraft] = createSignal("");
// The lines the draft was given for the changes asked for in the threads, by `<round>/<thread>/<change>` (see `draftNote`).
const drafted = new Map<string, string>();

/** Opens the "Finish review" dialog. */
export function openFinishDialog() {
  setOpen(true);
}

/**
 * Finishing the review: a large box for the final review note, which goes to
 * the agent with the `finished` event and is saved with the round's threads.
 * The note is optional, and starts as a draft: the changes asked for in the
 * conversations (`Thread.changes`), one line each, kept up to date while the
 * reviewer has not rewritten them. Cmd/Ctrl+Enter finishes, Esc closes. Below the note,
 * a collapsed block holds every thread of the round in full, to look through
 * the discussion while writing the verdict; "Show in the review" closes the
 * dialog (the draft stays) and goes to the thread.
 *
 * The review is finished as a whole, from any round. Opened on a past round,
 * the dialog says so and lists the threads of the latest round, the ones the
 * agent gets; they are only read there, since "Show in the review" would
 * have to leave the round being read.
 */
export function FinishDialog() {
  const comments = useComments();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const review = useReview();
  const past = () => !review.isLatest();
  const [latest] = createResource(
    () => open() && past(),
    async () => ((await (await fetch(endpoint("threads"))).json()) as ThreadsState).threads,
  );
  const threads = () => (past() ? latest() : comments.state()?.threads) ?? [];
  const unanswered = () => threads().filter((t) => t.messages.at(-1)?.author === "user").length;
  const changes = () => threads().reduce((n, t) => n + (t.changes?.length ?? 0), 0);
  createEffect(() => {
    const round = review()?.rounds.at(-1)?.id;
    if (!open() || !round) return;
    // Only the threads of the latest round, once they are here: an empty list would take every drafted line back.
    const state = comments.state();
    const list = past() ? latest() : state?.round === round ? state.threads : undefined;
    if (!list) return;
    const items = new Map(list.flatMap((t) => (t.changes ?? []).map((c) => [`${round}/${t.id}/${c.id}`, changeItem(round, t, c)] as const)));
    setDraft((note) => draftNote(note, items, drafted));
  });

  // Closing fades the dialog out, faster than it came in (150ms against 200ms), then takes it away.
  // "Show in the review" takes it away at once: the page moves to a thread under it.
  let backdrop: HTMLDivElement | undefined;
  let dialog: HTMLDivElement | undefined;
  let leaving = false;
  const leave = () => {
    if (leaving) return;
    if (!backdrop || !dialog || matchMedia("(prefers-reduced-motion: reduce)").matches) return setOpen(false);
    leaving = true;
    const timing = { duration: 150, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" as const };
    backdrop.animate({ opacity: [1, 0] }, timing);
    dialog.animate({ opacity: [1, 0], scale: [1, 0.97] }, timing).finished.then(() => {
      leaving = false;
      setOpen(false);
    });
  };
  const close = () => {
    if (!busy()) leave();
  };
  const finish = async () => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      await comments.finish(draft());
      setDraft("");
      leave();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={open()}>
      <div class="modal-backdrop" ref={backdrop} onClick={close}>
        <div
          ref={dialog}
          class="modal finish-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="finish-title"
          onClick={(e) => e.stopPropagation()}
          // Keep page shortcuts (the Code page's j/k/…) from firing behind the dialog.
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") close();
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void finish();
          }}
        >
          <div class="modal-title" id="finish-title">
            Finish review
            <button class="icon-button" onClick={close} title="Close (Esc)" aria-label="Close">
              <XmarkIcon />
            </button>
          </div>
          <p class="muted finish-summary">
            {threads().length === 0 ? "No conversations" : threads().length === 1 ? "1 conversation" : `${threads().length} conversations`}
            {changes() === 0 ? "" : changes() === 1 ? ", 1 requested change" : `, ${changes()} requested changes`}.
            <Show when={unanswered() > 0}> {unanswered() === 1 ? "1 is" : `${unanswered()} are`} still waiting for an answer.</Show> The agent
            gets your note and closes the server.
            <Show when={past() && review()}>{(r) => <> You are reading round {r().round.id}; this finishes the whole review, and the conversations are those of the latest round, {r().rounds.at(-1)!.id}.</>}</Show>
          </p>
          <textarea
            ref={(el) => setTimeout(() => el.focus())}
            class="finish-note"
            placeholder="Final review note (optional): your overall verdict, what must change before merging, what can wait…"
            value={draft()}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <Show when={threads().length > 0}>
            <details class="finish-threads">
              <summary>
                <ChevronRightIcon class="chevron" />
                {threads().length === 1 ? "Read the conversation" : `Read all ${threads().length} conversations`}
              </summary>
              <ThreadsInFull threads={threads()} onShow={past() ? undefined : () => setOpen(false)} />
            </details>
          </Show>
          <Show when={error()}>
            <p class="error">Could not finish: {error()}</p>
          </Show>
          <div class="finish-actions">
            <span class="muted finish-hint">
              <kbd>⌘/Ctrl</kbd> <kbd>Enter</kbd> to finish
            </span>
            <button class="button" onClick={close} disabled={busy()}>
              Cancel
            </button>
            <button class="button primary" onClick={() => void finish()} disabled={busy()}>
              Finish review
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}
