import { Show, createSignal } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { slicePath, useSlices } from "../slices.tsx";
import { useReview } from "../review.tsx";
import { XmarkIcon } from "../icons.tsx";

// Module-level so that the header's "+" opens the one dialog rendered by the
// layout, and a question survives closing and reopening it.
const [open, setOpen] = createSignal(false);
const [question, setQuestion] = createSignal("");

/** Opens the "Ask a question" dialog. */
export function openAskDialog() {
  setOpen(true);
}

/**
 * A question of the reviewer's own: the agent answers it with a new slice of
 * the review (see pages/SlicePage.tsx), opened as soon as it is asked for, so
 * the answer is read while it is written. Enter asks, Shift+Enter makes a new line, Esc closes.
 */
export function AskDialog() {
  const slices = useSlices();
  const review = useReview();
  const navigate = useNavigate();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const close = () => {
    if (!busy()) setOpen(false);
  };
  const ask = async () => {
    const text = question().trim();
    if (busy() || !text) return;
    setBusy(true);
    setError(undefined);
    try {
      const id = await slices.ask(text);
      setQuestion("");
      setOpen(false);
      navigate(review.link(slicePath(id)));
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
          class="modal ask-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ask-title"
          onClick={(e) => e.stopPropagation()}
          // Keep page shortcuts (the Code page's j/k/…) from firing behind the dialog.
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") close();
            // Enter in the question asks it; on a button it presses that button.
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target instanceof HTMLTextAreaElement) {
              e.preventDefault();
              void ask();
            }
          }}
        >
          <div class="modal-title" id="ask-title">
            Ask a question
            <button class="icon-button" onClick={close} title="Close (Esc)" aria-label="Close">
              <XmarkIcon />
            </button>
          </div>
          <p class="muted ask-summary">The agent looks into the code and answers with a slice of the review: a page of its own, with the part of the change it is about as a diff to review apart from the rest.</p>
          <textarea
            ref={(el) => setTimeout(() => el.focus())}
            class="finish-note ask-question"
            aria-label="Your question"
            placeholder="Show me only the … part. How does … work? What happens when …?"
            value={question()}
            onInput={(e) => setQuestion(e.currentTarget.value)}
          />
          <Show when={error()}>
            <p class="error">Could not ask: {error()}</p>
          </Show>
          <div class="finish-actions">
            <span class="muted finish-hint">
              <kbd>Enter</kbd> to ask, <kbd>Shift</kbd> <kbd>Enter</kbd> for a new line
            </span>
            <button class="button" onClick={close} disabled={busy()}>
              Cancel
            </button>
            <button class="button primary" onClick={() => void ask()} disabled={busy() || !question().trim()}>
              Ask
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}
