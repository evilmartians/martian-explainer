import { For, Show, createEffect, createSignal, on } from "solid-js";
import type { GrillThread } from "../../core/grill/types.ts";
import { grillStatus, grillQuestions } from "../../core/grill/questions.ts";
import { useComments } from "../comments.tsx";
import { XmarkIcon } from "../icons.tsx";
import { setAnswers } from "./api.ts";

// Module-level, as in FinishDialog.tsx: the header's button opens the one dialog, and what was written survives closing it.
const [open, setOpen] = createSignal(false);
const [note, setNote] = createSignal("");
/**
 * The answers as the user rewrote them here, by question id, each with the
 * noted answer it was written over; the rest are shown as noted. What was
 * written survives closing the dialog, but not a newer decision: when the
 * dialog opens again, an edit of a question decided anew meanwhile (in its
 * chat, with "Accept recommendation") is dropped, and the newer decision is shown.
 */
const [written, setWritten] = createSignal<Record<number, { text: string; over: string }>>({});

/** Opens the dialog that finishes a grill. */
export function openGrillFinishDialog() {
  setOpen(true);
}

/**
 * Finishing a grill: every question with its answer in a box of its own, to
 * read through and correct, or to answer on the spot the ones still open; an
 * emptied box takes the answer back. Below them, a note for the agent on
 * what to do with the answers. The agent gets both and does not start
 * building unless the note tells it to. Cmd/Ctrl+Enter finishes, Esc closes.
 */
export function GrillFinishDialog() {
  const comments = useComments();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  /** As on the page: the questions another answer made irrelevant come last. */
  const questions = () => {
    const all = grillQuestions(comments.state()?.threads ?? []);
    return [...all.filter((t) => !t.grill.irrelevant), ...all.filter((t) => t.grill.irrelevant)];
  };
  /** The answer a question has: none for an irrelevant one, whatever was decided on it before. */
  const noted = (t: GrillThread) => (grillStatus(t) === "irrelevant" ? "" : (t.grill.answer ?? ""));
  /** What was written here for a question. */
  const edit = (t: GrillThread) => written()[t.id]?.text;
  // On opening only: a decision that arrives while the user is typing here does not take the text from under them.
  createEffect(
    on(open, (isOpen) => {
      if (!isOpen) return;
      const stands = new Map(questions().map((t) => [t.id, noted(t)]));
      setWritten(Object.fromEntries(Object.entries(written()).filter(([id, e]) => stands.get(Number(id)) === e.over)));
    }),
  );
  /** The answer in a question's box: what was written here, else the noted one. */
  const answerOf = (t: GrillThread) => edit(t) ?? noted(t);
  /** Where a question ends up if finished now: an answer written here decides it. */
  const outcome = (t: GrillThread) => (edit(t)?.trim() ? "answered" : grillStatus(t) === "answered" && edit(t) !== undefined ? "open" : grillStatus(t));
  const count = (status: string) => questions().filter((t) => outcome(t) === status).length;
  const close = () => {
    if (!busy()) setOpen(false);
  };
  const finish = async () => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      // Only what was changed here: the rest is as the server has it.
      const changed = Object.fromEntries(questions().flatMap((t) => (edit(t) !== undefined && edit(t)!.trim() !== noted(t) ? [[t.id, edit(t)!]] : [])));
      if (Object.keys(changed).length > 0) await setAnswers(changed);
      await comments.finish(note());
      setNote("");
      setWritten({});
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
          class="modal finish-modal grill-finish"
          role="dialog"
          aria-modal="true"
          aria-labelledby="grill-finish-title"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") close();
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void finish();
          }}
        >
          <div class="modal-title" id="grill-finish-title">
            Finish
            <button class="icon-button" onClick={close} title="Close (Esc)" aria-label="Close">
              <XmarkIcon />
            </button>
          </div>
          <p class="muted finish-summary">
            {questions().length === 1 ? "1 question" : `${questions().length} questions`}: {count("answered")} answered
            {count("skipped") > 0 ? `, ${count("skipped")} with no decision` : ""}
            {count("irrelevant") > 0 ? `, ${count("irrelevant")} no longer relevant` : ""}
            {count("open") > 0 ? `, ${count("open")} open` : ""}. The agent gets the answers as you leave them here.
          </p>
          <ol class="grill-answers">
            <For each={questions()}>
              {(t) => (
                <li>
                  <label for={`grill-answer-${t.id}`}>{t.anchor.title}</label>
                  <textarea
                    id={`grill-answer-${t.id}`}
                    rows={2}
                    placeholder={
                      grillStatus(t) === "irrelevant"
                        ? `No longer relevant: ${t.grill.irrelevant!.reason} Write an answer to decide it after all.`
                        : grillStatus(t) === "skipped"
                          ? "No decision. Write an answer to decide it after all."
                          : "No answer yet. Write one, or leave it open."
                    }
                    value={answerOf(t)}
                    onInput={(e) => setWritten({ ...written(), [t.id]: { text: e.currentTarget.value, over: noted(t) } })}
                  />
                </li>
              )}
            </For>
          </ol>
          <label class="grill-note-label" for="grill-note">
            What next?
          </label>
          <textarea
            id="grill-note"
            ref={(el) => setTimeout(() => el.focus({ preventScroll: true }))}
            class="finish-note grill-note"
            placeholder="A note for the agent (optional). It will not start building unless you say so here: “implement it”, “write a plan first”…"
            value={note()}
            onInput={(e) => setNote(e.currentTarget.value)}
          />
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
              Finish
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}
