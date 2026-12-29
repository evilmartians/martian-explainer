import { For, Show, createSignal } from "solid-js";
import type { GrillThread } from "../../core/grill/types.ts";
import { grillStatus, grillQuestions, recommendationOf } from "../../core/grill/questions.ts";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { CommentThread } from "../components/CommentThread.tsx";
import { CheckIcon, ChevronRightIcon, PlusIcon, XmarkIcon } from "../icons.tsx";
import { agree, askQuestion, explainAgain, findMoreQuestions, reopen, useGrillInfo } from "./api.ts";
import "./grill.css";

/**
 * A grill (`/mex:grill`): the open questions about an idea, one block each -
 * the question, what is to be decided, and "Answer", which opens the chat of
 * that question under it (the cross in the chat's corner hides it again). The user and the agent discuss it there until the
 * user has decided; the agent then notes the answer, which shows in the
 * block, and may add the questions the answer opens to the end of the list.
 * The chat stays, so an answer can be changed by saying so. A question can
 * also be answered in one click with "Accept recommendation", which takes the agent's
 * recommendation, and the user can add questions of their own, which the
 * agent then gives an explanation, options and a recommendation too. An answer
 * may make other questions irrelevant: those are labelled, say why, and move
 * to the end of the list, where "Take up again" brings one back. An answer
 * may also leave a note on a question it bears on: what it means for it. A
 * decision that makes the change more complex than it had to be says so
 * under its answer, as the options do.
 */
export function GrillPage() {
  const review = useReview();
  const comments = useComments();
  const info = useGrillInfo();
  const questions = () => grillQuestions(comments.state()?.threads ?? []);
  /** As listed: the questions another answer made irrelevant go after the rest. Each keeps the number it was asked under. */
  const listed = () => [...questions().filter((t) => !t.grill.irrelevant), ...questions().filter((t) => t.grill.irrelevant)];
  const titleOf = (id: number) => questions().find((t) => t.id === id)?.anchor.title;
  /** The questions whose chat is open. */
  const [open, setOpen] = createSignal<ReadonlySet<number>>(new Set());
  const toggle = (id: number) => {
    const next = new Set(open());
    next.has(id) ? next.delete(id) : next.add(id);
    setOpen(next);
  };
  const finding = () => !!comments.state()?.findingMore;
  const looking = () => (comments.state()?.agent === "working" || finding()) && !comments.state()?.finished;
  /**
   * Asked for more, and the agent that would look is not there to hear it. One that took the request is at work,
   * however long it reads before its first question (which the server would call silence), unless its process ended.
   */
  const unheard = () => {
    const state = comments.state();
    return finding() && (state?.agent === "gone" || (state?.findingMore === "asked" && state.agent === "silent"));
  };

  return (
    <Show when={review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div class="grill">
          <header class="grill-header">
            <h1>{r().subject}</h1>
            <Show when={info()?.ideaHtml}>
              {(html) => (
                <details class="grill-idea">
                  <summary>
                    <ChevronRightIcon class="chevron" />
                    The idea as the agent understood it
                  </summary>
                  <div class="prose" innerHTML={html()} />
                </details>
              )}
            </Show>
          </header>
          <div class="grill-questions">
            {/* Keyed by the thread, so a question that moves keeps its block, with the chat open in it. */}
            <For each={listed()}>
              {(t) => <Question thread={t} number={questions().indexOf(t) + 1} open={open().has(t.id)} onToggle={() => toggle(t.id)} titleOf={titleOf} />}
            </For>
          </div>
          <Show when={looking()}>
            <div class="in-progress" role="status">
              <span class="spinner" aria-hidden="true" />
              <div>
                <strong>{finding() ? "The agent is looking for more questions." : "The agent is looking for open questions."}</strong>{" "}
                <span class="muted">
                  {unheard()
                    ? "It is not listening right now: it starts when it is back in the terminal, or run /mex:grill again."
                    : questions().length === 0
                      ? "They appear here one by one."
                      : "More may appear below; you can go on answering."}
                </span>
              </div>
            </div>
          </Show>
          <Show when={!looking() && questions().length === 0 && comments.state()}>
            <p class="muted">No questions yet.</p>
          </Show>
          {/* Once finished, the agent has the answers: the list is as it got it. */}
          <Show when={!comments.readOnly() && comments.state() && !comments.state()?.finished}>
            <div class="grill-more">
              <AddQuestion />
              <button
                class="button"
                disabled={looking()}
                title="The agent reads the idea, the code and your answers so far again, and adds the questions it finds"
                onClick={() => void findMoreQuestions()}
              >
                Find more questions
              </button>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}

/** An answered question has no label: its answer and its green border say it. */
const STATUS_LABEL = { open: "", answered: "", skipped: "no decision", irrelevant: "no longer relevant" } as const;

function Question(props: { thread: GrillThread; number: number; open: boolean; onToggle: () => void; /** The title of another question, by its id. */ titleOf: (id: number) => string | undefined }) {
  const comments = useComments();
  const t = () => props.thread;
  const status = () => grillStatus(t());
  const said = () => t().messages.length;
  /** Of a question the user added: its explanation is being written, or could not be. None comes once finished, or for a question that is decided or irrelevant. */
  const explaining = () => (comments.state()?.finished || status() !== "open" ? undefined : comments.state()?.explaining?.[t().id]);
  return (
    <article class="grill-question" classList={{ [status()]: true }} data-question={t().id}>
      <header class="grill-question-head">
        <span class="grill-question-number">{props.number}</span>
        <h2>{t().anchor.title}</h2>
        <Show when={STATUS_LABEL[status()]}>{(label) => <span class="badge grill-question-status">{label()}</span>}</Show>
      </header>
      <Show when={t().grill.descriptionHtml}>{(html) => <div class="prose grill-question-description" innerHTML={html()} />}</Show>
      <Show when={explaining()}>
        {(job) => (
          <p class="grill-question-explaining" role="status">
            <Show when={job().error} fallback={<span class="thinking">Agent is writing an explanation and options…</span>}>
              {(reason) => (
                <span class="answer-failed">
                  Not explained: {reason()}{" "}
                  <button type="button" class="button" onClick={() => void explainAgain(t().id).catch(() => {})}>
                    Retry
                  </button>
                </span>
              )}
            </Show>
          </p>
        )}
      </Show>
      <Show when={status() !== "irrelevant" && t().grill.context?.length}>
        <ul class="grill-question-context">
          <For each={t().grill.context}>
            {(note) => (
              <li>
                <span innerHTML={note.html} />
                <Show when={props.titleOf(note.by)}>{(title) => <span class="muted"> From the answer to “{title()}”.</span>}</Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={t().grill.irrelevant}>
        {(moot) => (
          <p class="grill-question-moot">
            {moot().reason}
            <Show when={props.titleOf(moot().by)}>{(title) => <span class="muted"> After the answer to “{title()}”.</span>}</Show>
          </p>
        )}
      </Show>
      <Show when={status() !== "irrelevant" && t().grill.answerHtml}>
        {(html) => (
          <div class="grill-question-answer">
            <div class="grill-question-answer-label">
              <CheckIcon />
              Answer
            </div>
            <div innerHTML={html()} />
            {/* As on an option, see core/grill/render.ts. */}
            <Show when={status() === "answered" && t().grill.complexity}>
              {(complexity) => (
                <div class="grill-complexity">
                  <span class={`grill-complexity-level ${complexity().level}`}>{complexity().level === "high" ? "High" : "Medium"} complexity.</span> <span innerHTML={complexity().html} />
                </div>
              )}
            </Show>
          </div>
        )}
      </Show>
      <div class="grill-question-actions">
        <Show
          when={!comments.readOnly() && !comments.state()?.finished}
          fallback={
            <Show when={said() > 0 && !props.open}>
              <button class="button" onClick={props.onToggle}>
                Read the discussion
              </button>
            </Show>
          }
        >
          {/* The chat is closed where it is: by the cross in its own corner. */}
          <Show when={!props.open}>
            <button class="button" classList={{ primary: status() === "open" }} onClick={props.onToggle}>
              {status() === "answered" ? "Discuss or change" : status() === "irrelevant" ? "Discuss" : "Answer"}
            </button>
          </Show>
          <Show when={status() === "open"}>
            {/* The server refuses a second click, or one on a question decided meanwhile. */}
            <Show when={recommendationOf(t().grill.description)}>
              <button class="button" title="Take the recommendation as the answer" onClick={() => void agree(t().id).catch(() => {})}>
                Accept recommendation
              </button>
            </Show>
          </Show>
          <Show when={status() === "skipped" || status() === "irrelevant"}>
            <button class="button" onClick={() => void reopen(t().id)}>
              Take up again
            </button>
          </Show>
        </Show>
        <Show when={said() > 0 && !props.open}>
          <span class="muted grill-question-said">{said() === 1 ? "1 message" : `${said()} messages`}</span>
        </Show>
      </div>
      <Show when={props.open}>
        <div class="grill-question-chat">
          <div class="grill-question-chat-head">
            Discussion
            <button class="icon-button" onClick={props.onToggle} title="Hide the chat; the discussion is kept" aria-label="Hide the chat">
              <XmarkIcon />
            </button>
          </div>
          {/* Once finished, nobody answers any more: the discussion is there to be read. */}
          <CommentThread thread={t()} readOnly={comments.state()?.finished} invite="Your answer, or what you want to discuss first…" />
        </div>
      </Show>
    </article>
  );
}

/** "Add a question", which opens a small form: the question in a line, and optionally more about it. The agent adds the explanation and the options. */
function AddQuestion() {
  const comments = useComments();
  const [adding, setAdding] = createSignal(false);
  const [title, setTitle] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const close = () => {
    setAdding(false);
    setTitle("");
    setDescription("");
    setError(undefined);
  };
  const add = async () => {
    if (!title().trim() || busy()) return;
    setBusy(true);
    try {
      await askQuestion(title().trim(), description().trim());
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Show
      when={adding()}
      fallback={
        <button class="button grill-add-question-button" onClick={() => setAdding(true)}>
          <PlusIcon />
          Add a question
        </button>
      }
    >
      <form
        class="grill-add-question"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void add();
        }}
      >
        <input ref={(el) => setTimeout(() => el.focus())} type="text" placeholder="Your question" aria-label="Your question" value={title()} onInput={(e) => setTitle(e.currentTarget.value)} />
        <textarea placeholder="More about it (optional)" aria-label="More about it" rows={2} value={description()} onInput={(e) => setDescription(e.currentTarget.value)} />
        <Show when={error()}>
          <p class="error">Could not add it: {error()}</p>
        </Show>
        <div class="composer-actions">
          <button type="button" class="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="button primary" disabled={busy() || !title().trim()}>
            Add
          </button>
        </div>
      </form>
    </Show>
  );
}
