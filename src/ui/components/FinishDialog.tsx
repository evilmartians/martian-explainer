import { Show, createSignal } from "solid-js";
import { useComments } from "../comments.tsx";
import { ThreadsInFull } from "./ThreadList.tsx";

// Module-level so that any "Finish review" button can open the one dialog
// rendered by the layout, and a draft survives closing and reopening it.
const [open, setOpen] = createSignal(false);
const [draft, setDraft] = createSignal("");

/** Opens the "Finish review" dialog. */
export function openFinishDialog() {
  setOpen(true);
}

/**
 * Finishing the review: a large box for the final review note, which goes to
 * the agent with the `finished` event and is saved with the round's threads.
 * The note is optional. Cmd/Ctrl+Enter finishes, Esc closes. Below the note,
 * a collapsed block holds every thread of the round in full, to look through
 * the discussion while writing the verdict; "Show in the review" closes the
 * dialog (the draft stays) and goes to the thread.
 */
export function FinishDialog() {
  const comments = useComments();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const threads = () => comments.state()?.threads ?? [];
  const unanswered = () => threads().filter((t) => t.messages.at(-1)?.author === "user").length;

  const close = () => {
    if (!busy()) setOpen(false);
  };
  const finish = async () => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      await comments.finish(draft());
      setDraft("");
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={open()}>
      <div class="modal-backdrop" onClick={close}>
        <div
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
            <button class="icon-button" onClick={close} title="Close (Esc)">
              ×
            </button>
          </div>
          <p class="muted finish-summary">
            {threads().length === 0 ? "No conversations." : threads().length === 1 ? "1 conversation." : `${threads().length} conversations.`}
            <Show when={unanswered() > 0}> {unanswered() === 1 ? "1 is" : `${unanswered()} are`} still waiting for an answer.</Show> The agent
            gets your note and closes the server.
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
              <summary>{threads().length === 1 ? "Read the conversation" : `Read all ${threads().length} conversations`}</summary>
              <ThreadsInFull threads={threads()} onShow={close} />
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
