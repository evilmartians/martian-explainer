import { For, Show, createEffect, createSignal, on } from "solid-js";
import type { RequestedChange, Thread } from "../../core/types.ts";
import { useComments } from "../comments.tsx";
import { CheckIcon, ChevronRightIcon } from "../icons.tsx";

// A passage selected inside a thread, waiting to be quoted in its reply box.
const [quoted, setQuoted] = createSignal<{ threadId: number; quote: string } | null>(null);

/** Puts `quote`, quoted, into the reply box of thread `threadId` and focuses it. */
export function quoteInReply(threadId: number, quote: string) {
  setQuoted({ threadId, quote });
}

/** What a thread that does not exist yet needs: its first comment starts it. */
export interface FirstComment {
  placeholder?: string;
  /** Keep a draft alive when the box is re-created elsewhere (a line range being extended). */
  initialText?: string;
  onTextChange?: (text: string) => void;
  start: (text: string) => Promise<void>;
  cancel: () => void;
}

/**
 * One GitHub-style thread: messages, a pending marker, and a reply box that
 * is always there, so a conversation goes on without opening it each time.
 * A thread that asks for changes to the code lists them after its messages,
 * folded to one line above the reply box: that is what the draft of the final
 * review note gets (`Thread.changes`).
 * Without a `thread` it is a comment being written: the box alone, which
 * starts the thread with `first` and stays, with its focus, as the reply box
 * of that thread once `thread` is set.
 * A grill's question is a thread from the start, with nothing said yet: opened
 * with `invite`, its reply box asks for the first message.
 * `readOnly` (a thread of an earlier round, embedded with `@thread`) or a
 * past round shown: no reply box.
 */
export function CommentThread(props: { thread: Thread | undefined; first?: FirstComment; readOnly?: boolean; /** The reply box of a thread opened to be written in (a grill's question): its placeholder, and it takes the focus. */ invite?: string }) {
  const comments = useComments();
  const readOnly = () => props.readOnly || comments.readOnly();
  const waiting = () => props.thread?.messages.at(-1)?.author === "user";
  /** Why the last comment has no answer and gets none until it is asked for again. */
  const failed = () => (waiting() && props.thread ? comments.state()?.failed?.[props.thread.id] : undefined);
  // The answer in progress: its text while it is being written (the message replaces it), before that what the answerer is doing.
  const progress = () => (props.readOnly || !props.thread ? undefined : comments.draftFor(props.thread));
  const draft = () => (progress()?.html ? progress() : undefined);
  const [insert, setInsert] = createSignal<{ text: string }>();
  createEffect(() => {
    const q = quoted();
    if (!q || q.threadId !== props.thread?.id) return;
    setInsert({ text: `> ${q.quote}\n\n` });
    setQuoted(null);
  });
  // Keep the latest message in view when the list scrolls: on open, as new messages arrive and as an answer grows.
  let messages: HTMLDivElement | undefined;
  createEffect(
    on([() => props.thread?.messages.length, waiting, () => draft()?.html], () => {
      if (messages) messages.scrollTop = messages.scrollHeight;
    }),
  );
  return (
    // `data-thread` lets a selection inside the thread be quoted in a reply; `data-thread-id` is how a
    // thread is found to be focused (threadFocus.ts) - not a copy embedded with `@thread` or listed in a dialog.
    <div class="thread" data-thread={readOnly() ? undefined : props.thread?.id} data-thread-id={props.readOnly ? undefined : props.thread?.id}>
      {/* Scrolls inside a margin card once a discussion gets long (see styles.css). */}
      <div class="thread-messages" ref={messages}>
        <For each={props.thread?.messages}>
          {(m) => (
            <div class={`message ${m.author}`}>
              <div class="message-author">{m.author === "agent" ? "agent" : "you"}</div>
              <div class="prose message-body" innerHTML={m.html} />
            </div>
          )}
        </For>
        <Show when={draft()}>
          {(d) => (
            <div class="message agent draft">
              <div class="message-author">agent</div>
              <div class="prose message-body" innerHTML={d().html} />
            </div>
          )}
        </Show>
        <Show when={readOnly() && props.thread?.changes}>{(changes) => <RequestedChanges changes={changes()} />}</Show>
        <Show when={waiting() && !draft()}>
          <div class="message pending">
            <Show when={!readOnly()} fallback={<span>Not answered.</span>}>
              <Show when={comments.state()?.agentConnected} fallback={<span>Waiting for the agent. It is not listening right now; the answer comes when it reconnects.</span>}>
                <Show when={failed()} fallback={<span class="thinking">{progress()?.activity ?? "Agent is thinking"}…</span>}>
                  {(reason) => (
                    <span class="answer-failed">
                      Not answered: {reason()}{" "}
                      <Show when={!comments.state()?.finished}>
                        <button type="button" class="button" onClick={() => void comments.retry(props.thread!.id)}>
                          Retry
                        </button>
                      </Show>
                    </span>
                  )}
                </Show>
              </Show>
            </Show>
          </div>
        </Show>
      </div>
      <Show when={!readOnly()}>
        {/* Out of the scrolling messages and folded to a line: a long list would push the latest message out of view. */}
        <Show when={props.thread?.changes}>{(changes) => <RequestedChanges changes={changes()} folds />}</Show>
        {/* The next message can be typed while the agent answers, but is sent only after the answer, or when there will be none. With no agent listening nothing is being answered, so more can be added. */}
        <CommentComposer
          placeholder={props.thread ? (props.invite && props.thread.messages.length === 0 ? props.invite : "Reply…") : props.first?.placeholder}
          reply={!!props.thread}
          autofocus={!props.thread || !!props.invite}
          submitLabel={props.invite ? "Send" : undefined}
          steady={!!props.invite}
          disabled={waiting() && !failed() && !!comments.state()?.agentConnected}
          insert={insert()}
          initialText={props.first?.initialText}
          onTextChange={(text) => {
            if (!props.thread) props.first?.onTextChange?.(text);
          }}
          onSubmit={(text) => (props.thread ? comments.reply(props.thread.id, text) : props.first!.start(text))}
          onCancel={() => props.first?.cancel()}
        />
      </Show>
    </div>
  );
}

/** The changes a thread asks for. With `folds`, one line with the start of the first change until it is clicked; otherwise in full. */
function RequestedChanges(props: { changes: RequestedChange[]; folds?: boolean }) {
  const [open, setOpen] = createSignal(false);
  const label = () => (props.changes.length === 1 ? "Requested change" : `${props.changes.length} requested changes`);
  return (
    <div class="message noted" classList={{ folds: props.folds }}>
      <Show
        when={props.folds}
        fallback={
          <div class="message-author">
            <CheckIcon />
            {label()}
          </div>
        }
      >
        <button type="button" class="message-author noted-head" aria-expanded={open()} onClick={() => setOpen(!open())}>
          <CheckIcon />
          <span class="noted-label">{label()}</span>
          <span class="noted-preview">{open() ? "" : props.changes[0].text}</span>
          <ChevronRightIcon class="chevron" />
        </button>
      </Show>
      <Show when={!props.folds || open()}>
        <div class="noted-body">
          <Show when={props.changes.length > 1} fallback={props.changes[0].text}>
            <ul>
              <For each={props.changes}>{(c) => <li>{c.text}</li>}</For>
            </ul>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/**
 * Textarea plus Comment/Cancel. Cmd/Ctrl+Enter submits. A new `insert`
 * appends its text and focuses the textarea. `reply` is the box under a
 * thread: one line until it is used, no Cancel, and it keeps the focus after
 * a message is sent; it may turn true while the box is shown, when its comment has started the thread.
 * `disabled` holds sending back, not typing. `initialText`/`onTextChange` keep a draft alive
 * when the composer is re-created elsewhere (a line range being extended).
 */
function CommentComposer(props: {
  placeholder?: string;
  /** Default: "Comment". */
  submitLabel?: string;
  /**
   * The box keeps its height when it loses the focus. A reply box otherwise shrinks to a line, which moves
   * everything under it: in a page of blocks with buttons (a grill), the press on a button below takes the
   * focus, the button moves away from under the pointer, and the click is lost.
   */
  steady?: boolean;
  reply?: boolean;
  disabled?: boolean;
  autofocus?: boolean;
  insert?: { text: string };
  initialText?: string;
  onTextChange?: (text: string) => void;
  onSubmit: (text: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [text, setTextSignal] = createSignal(props.initialText ?? "");
  const setText = (value: string | ((prev: string) => string)) => {
    // Not `onTextChange?.(setTextSignal(value))`: without a listener that would skip setting the text.
    const next = setTextSignal(value);
    props.onTextChange?.(next);
  };
  const [busy, setBusy] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  let textarea: HTMLTextAreaElement | undefined;
  createEffect(() => {
    const insert = props.insert;
    if (!insert) return;
    setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${insert.text}` : insert.text));
    setTimeout(() => textarea && focusEnd(textarea));
  });

  const submit = async () => {
    const value = text().trim();
    if (!value || busy() || props.disabled) return;
    setBusy(true);
    try {
      await props.onSubmit(value);
      setText("");
      if (props.reply) textarea?.focus({ preventScroll: true }); // the click on Comment took the focus
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    setText("");
    props.onCancel?.();
  };

  return (
    <form
      class="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={(el) => {
          textarea = el;
          if (props.autofocus) setTimeout(() => focusEnd(el));
        }}
        placeholder={props.placeholder ?? "Ask a question or leave a comment"}
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void submit();
          // A reply box is not closed, so Escape only leaves it; the text stays.
          if (e.key === "Escape") props.reply ? e.currentTarget.blur() : cancel();
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        rows={props.reply && !props.steady && !focused() && !text() ? 1 : 3}
      />
      <div class="composer-actions">
        <Show when={!props.reply}>
          <button type="button" class="button" onClick={cancel}>
            Cancel
          </button>
        </Show>
        <button type="submit" class="button primary" disabled={busy() || props.disabled || !text().trim()}>
          {props.submitLabel ?? "Comment"}
        </button>
      </div>
    </form>
  );
}

/**
 * Focuses the textarea with the caret at the end and brings the whole
 * composer (with its buttons) into view: the reply box at the bottom of a
 * margin card is often below the fold. Waits two frames so the margin
 * layout, which runs on the next frame after the card grows, has settled.
 */
function focusEnd(el: HTMLTextAreaElement) {
  el.focus({ preventScroll: true });
  el.setSelectionRange(el.value.length, el.value.length);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => (el.closest(".composer") ?? el).scrollIntoView({ block: "nearest" })),
  );
}
