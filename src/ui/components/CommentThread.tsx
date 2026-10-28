import { For, Show, createSignal } from "solid-js";
import type { Thread } from "../../core/types.ts";
import { useComments } from "../comments.tsx";

/**
 * One GitHub-style thread: messages, a pending marker, and a reply box.
 * `readOnly` (a thread of an earlier round, embedded with `@thread`) or a
 * past round shown: no reply box.
 */
export function CommentThread(props: { thread: Thread; readOnly?: boolean }) {
  const comments = useComments();
  const readOnly = () => props.readOnly || comments.readOnly();
  const waiting = () => props.thread.messages.at(-1)?.author === "user";
  return (
    <div class="thread">
      <For each={props.thread.messages}>
        {(m) => (
          <div class={`message ${m.author}`}>
            <div class="message-author">{m.author === "agent" ? "agent" : "you"}</div>
            <div class="prose message-body" innerHTML={m.html} />
          </div>
        )}
      </For>
      <Show when={waiting()}>
        <div class="message pending">
          <Show when={!readOnly()} fallback={<span>Not answered.</span>}>
            <Show when={comments.state()?.agentConnected} fallback={<span>Waiting for the agent. It is not listening right now; the answer comes when it reconnects.</span>}>
              <span>Agent is thinking…</span>
            </Show>
          </Show>
        </div>
      </Show>
      <Show when={!readOnly()}>
        <CommentComposer placeholder="Reply…" compact onSubmit={(text) => comments.reply(props.thread.id, text)} />
      </Show>
    </div>
  );
}

/** Textarea plus Comment/Cancel. Cmd/Ctrl+Enter submits. */
export function CommentComposer(props: {
  placeholder?: string;
  compact?: boolean;
  autofocus?: boolean;
  onSubmit: (text: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [text, setText] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [open, setOpen] = createSignal(!props.compact);

  const submit = async () => {
    const value = text().trim();
    if (!value || busy()) return;
    setBusy(true);
    try {
      await props.onSubmit(value);
      setText("");
      if (props.compact) setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    setText("");
    if (props.compact) setOpen(false);
    props.onCancel?.();
  };

  return (
    <Show when={open()} fallback={<button class="link-button composer-open" onClick={() => setOpen(true)}>{props.placeholder ?? "Comment…"}</button>}>
      <form
        class="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          ref={(el) => (props.autofocus || props.compact) && setTimeout(() => el.focus())}
          placeholder={props.placeholder ?? "Ask a question or leave a comment"}
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void submit();
            if (e.key === "Escape") cancel();
          }}
          rows={3}
        />
        <div class="composer-actions">
          <button type="button" class="button" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" class="button primary" disabled={busy() || !text().trim()}>
            Comment
          </button>
        </div>
      </form>
    </Show>
  );
}
