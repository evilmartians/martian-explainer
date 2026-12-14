import { For, Show, createEffect, createSignal, on, onCleanup, onMount, type JSX } from "solid-js";
import { A, useLocation, useNavigate } from "@solidjs/router";
import { ReviewProvider, useReview } from "./review.tsx";
import { CommentsProvider, useComments } from "./comments.tsx";
import { DecisionsProvider, useDecisions } from "./decisions.tsx";
import { QuestionsProvider, useQuestions } from "./questions.tsx";
import { ViewedProvider } from "./viewed.tsx";
import { serverConnected } from "./events.ts";
import { useProgress } from "./progress.ts";
import { FinishDialog, openFinishDialog } from "./components/FinishDialog.tsx";
import { AskDialog, openAskDialog } from "./components/AskDialog.tsx";
import { GrillFinishDialog, openGrillFinishDialog } from "./components/GrillFinishDialog.tsx";
import { questionStatus, questionsOf } from "../core/grillQuestion.ts";
import { ThreadsMenu } from "./components/ThreadList.tsx";
import { ThemePicker } from "./components/ThemePicker.tsx";
import type { AgentState, RoundInfo } from "../core/types.ts";
import { ArrowRightIcon, CircleCheckFillIcon, PlusIcon } from "./icons.tsx";

export function App(props: { children?: JSX.Element }) {
  return (
    <ReviewProvider>
      <CommentsProvider>
        <DecisionsProvider>
          <QuestionsProvider>
            <ViewedProvider>
              <Layout>{props.children}</Layout>
            </ViewedProvider>
          </QuestionsProvider>
        </DecisionsProvider>
      </CommentsProvider>
    </ReviewProvider>
  );
}

function Layout(props: { children?: JSX.Element }) {
  const review = useReview();
  const comments = useComments();
  const decisions = useDecisions();
  const questions = useQuestions();
  const progress = useProgress();
  // A grill (`/mex:grill`) has one page, its questions: no code, no rounds, no list of conversations.
  const grill = () => !!review()?.round.grill;
  const grillQuestions = () => questionsOf(comments.state()?.threads ?? []);
  const what = () => (grill() ? "Grill" : "Review");
  // The tab tells how far the review is, so it can be left in the background while it is written.
  createEffect(() => {
    const p = progress();
    document.title = p ? `[${p.done}/${p.total}${p.stopped ? " stopped" : ""}] ${TITLE}` : TITLE;
  });
  // The tabs of the question pages become one list when the bar has no room for them all.
  // Their width is only known while they are shown, so a change in them shows them again to be measured.
  const location = useLocation();
  const navigate = useNavigate();
  let nav: HTMLElement | undefined;
  let tabsWidth = 0;
  const [listed, setListed] = createSignal(false);
  const fit = () => {
    if (!nav) return;
    const bar = nav.parentElement!;
    const width = (els: Element[]) => els.reduce((sum, el) => sum + el.getBoundingClientRect().width + NAV_GAP, 0);
    const items = [...nav.children];
    const tabs = items.filter((el) => el.matches(".nav-question"));
    if (!listed()) tabsWidth = width(tabs);
    const rest = width(items.filter((el) => !el.matches(".nav-question, .nav-questions, .spinner")));
    // Its column of the bar; where the bar wraps (a narrow window), a whole row of it.
    const style = getComputedStyle(bar);
    const room = style.display === "grid" ? nav.clientWidth : bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    setListed(questions.pages().length > 0 && rest + tabsWidth > room + 1);
  };
  createEffect(
    on(
      () => questions.pages().map((p) => `${p.id}\n${p.title}\n${p.status}`).join("\n") + `\n${decisions()?.entries.length}\n${review()?.diff.length}\n${questions()?.canAsk}\n${!!progress()}`,
      () => {
        setListed(false);
        // once the tabs are back in the page
        queueMicrotask(fit);
      },
    ),
  );
  onMount(() => {
    const observer = new ResizeObserver(fit);
    observer.observe(nav!.parentElement!);
    // Its column narrows when the middle of the bar grows, which leaves the bar as wide as it was.
    observer.observe(nav!);
    onCleanup(() => observer.disconnect());
    void document.fonts?.ready.then(fit);
  });
  const currentQuestion = () => questions.pages().find((p) => location.pathname.endsWith(`/questions/${p.id}`))?.id ?? "";
  return (
    <>
      <div class="masthead" classList={{ finished: comments.state()?.finished }}>
        <header class="topbar">
          <nav class="topbar-nav" ref={nav}>
           <Show
            when={!grill()}
            fallback={
              <A href="/" end activeClass="active">
                Questions
                <span class="count" title="Answered, left with no decision or no longer relevant, of all questions">
                  {grillQuestions().filter((t) => questionStatus(t) !== "open").length}/{grillQuestions().length}
                </span>
              </A>
            }
           >
            {/* A diff-only round has no review to read: the tab stays in its place, so the bar does not jump, but leads nowhere. */}
            <Show
              when={!review()?.round.diffOnly}
              fallback={
                <span class="nav-disabled" aria-disabled="true" title="Diff-only review: no explanation was written for it">
                  Review
                </span>
              }
            >
              <A href={review.link("/")} end activeClass="active">
                Review
                {/* Shown on every page, so the Code page tells when the aspects are ready. */}
                <Show when={progress()}>
                  {(p) => (
                    <span
                      class="nav-progress"
                      classList={{ stopped: !!p().stopped }}
                      title={p().stopped ? `The agent stopped: ${p().done} of ${p().total} aspects written` : `The agent is writing the aspects: ${p().done} of ${p().total} ready`}
                    >
                      <Show when={!p().stopped}>
                        <span class="spinner" aria-hidden="true" />
                      </Show>
                      {p().done}/{p().total}
                    </span>
                  )}
                </Show>
              </A>
            </Show>
            <A href={review.link("/code")} activeClass="active">
              Code
              <Show when={review()}>{(r) => <span class="count">{r().diff.length}</span>}</Show>
            </A>
            {/* Only for projects that log decisions (the mex-breadcrumbs plugin): no extra UI for the rest. */}
            <Show when={decisions()?.entries.length}>
              {(n) => (
                <A href={review.link("/decisions")} activeClass="active">
                  Decisions
                  <span class="count">{n()}</span>
                </A>
              )}
            </Show>
            {/* The reviewer's own questions: a tab for each page that answers one, and "+" to ask another. */}
            <Show when={listed()}>
              <select
                class="round-picker nav-questions"
                classList={{ active: !!currentQuestion() }}
                value={currentQuestion()}
                onChange={(e) => e.currentTarget.value && navigate(review.link(`/questions/${e.currentTarget.value}`))}
                title="The pages that answer your questions"
                aria-label="Question pages"
              >
                <option value="" disabled hidden>
                  Questions · {questions.pages().length}
                </option>
                <For each={questions.pages()}>
                  {(p) => (
                    <option value={p.id} title={p.question}>
                      {p.status === "writing" ? "Writing: " : p.status === "failed" ? "Failed: " : ""}
                      {p.title}
                    </option>
                  )}
                </For>
              </select>
              <Show when={questions.pages().some((p) => p.status === "writing")}>
                <span class="spinner" aria-hidden="true" title="The agent is writing a page" />
              </Show>
            </Show>
            <For each={listed() ? [] : questions.pages()}>
              {(p) => (
                <A class="nav-question" href={review.link(`/questions/${p.id}`)} activeClass="active" title={p.question}>
                  <Show when={p.status === "writing"}>
                    <span class="spinner" aria-hidden="true" />
                  </Show>
                  <span class="nav-question-title" classList={{ failed: p.status === "failed" }}>
                    {p.title}
                  </span>
                </A>
              )}
            </For>
            <Show when={questions()?.canAsk}>
              <button class="icon-button nav-ask" title="Ask a question: the agent answers it with a page of its own" aria-label="Ask a question" onClick={openAskDialog}>
                <PlusIcon />
              </button>
            </Show>
           </Show>
          </nav>
          {/* In the true middle of the page, whatever the sides hold (the bar is a grid of two equal sides around it). */}
          <div class="topbar-center">
            <Show when={!grill()}>
              <RoundPicker />
              <ThreadsMenu />
            </Show>
          </div>
          <div class="topbar-status">
            <Show when={review.isLatest() && !comments.state()?.finished && comments.state()}>
              {(s) => (
                <>
                  <Show when={s().streamingOff}>
                    {(reason) => (
                      <span class="streaming-off" title={`Answers come from the agent in the terminal, each in one piece. Streaming them failed several times in a row: ${reason()}`}>
                        answers are not streamed
                      </span>
                    )}
                  </Show>
                  <span class="agent-status" classList={{ [s().agent]: true }} title={(grill() ? GRILL_AGENT_TITLE[s().agent] : AGENT_STATUS[s().agent].title) + (s().agent !== "waiting" && s().agentConnected ? " Your comments are still answered." : "")}>
                    {AGENT_STATUS[s().agent].label}
                  </span>
                </>
              )}
            </Show>
            <ThemePicker />
            {/* On a past round too: the review is finished as a whole, whatever round is being read. */}
            <Show when={comments.state() && !comments.state()?.finished}>
              <button class="button finish-button" onClick={() => (grill() ? openGrillFinishDialog() : openFinishDialog())}>
                {grill() ? "Finish" : "Finish review"}
                <ArrowRightIcon />
              </button>
            </Show>
          </div>
        </header>
        <Show when={comments.state()?.finished}>
          <div class="banner finished">
            <CircleCheckFillIcon class="finished-icon" />
            {/* Only what is known: whether the agent took the event, and whether the server still answers. */}
            {!serverConnected()
              ? `${what()} finished and saved. The server is closed; this page will not update any more.`
              : comments.state()?.finishTaken
                ? `${what()} finished. The agent is closing the server; this page will stop updating.`
                : `${what()} finished and saved. The agent has not picked it up yet; if it does not, the server closes itself.`}
          </div>
        </Show>
      </div>
      <Show when={!review.isLatest() && review()}>
        {(r) => (
          <div class="banner">
            This is round {r().round.id}, a past round: its discussion is read-only.{" "}
            <A href={review.link("/", r().rounds.at(-1)!.id)}>Go to the latest round</A>
          </div>
        )}
      </Show>
      <Show when={review()?.round.kind === "incremental" && review()}>
        {(r) => (
          <div class="round-note">
            This round reviews only the changes made since round {r().round.since}.{" "}
            <A href={review.link("/code?diff=full")}>See the whole change</A>
            <Show when={r().round.rebased}>
              {(rebased) => (
                <>
                  {" "}
                  The base of the change moved since then; what came with the new base is left out.
                  <Show when={rebased().conflicts.length > 0}>
                    {" "}
                    Carrying the change over to the new base conflicted in {rebased().conflicts.join(", ")}: where such a file has conflict
                    markers in its removed lines, they are the conflict as git left it, and the added lines are how it was resolved.
                  </Show>
                </>
              )}
            </Show>
            <Show when={r().round.baseMoved}>
              {" "}
              The base of the change moved since then, so edits that came from upstream into the same files show up here too.
            </Show>
          </div>
        )}
      </Show>
      <Show when={!serverConnected() && !comments.state()?.finished}>
        <div class="banner warning">Lost the connection to the mex server. It was closed or timed out; {grill() ? "run /mex:grill again to open it with its answers." : "run /mex again to start a new review."}</div>
      </Show>
      <FinishDialog />
      <AskDialog />
      <GrillFinishDialog />
      <main class="page">
        <Show when={!review.error()} fallback={<p class="error">Could not load the review: {review.error()}</p>}>
          {props.children}
        </Show>
      </main>
    </>
  );
}

const TITLE = "martian explainer";
/** The gap between the tabs of the top bar (styles.css). */
const NAV_GAP = 2;

const AGENT_STATUS: Record<AgentState, { label: string; title: string }> = {
  working: { label: "agent working", title: "The agent is writing the review." },
  waiting: { label: "agent connected", title: "The agent is waiting for your comments." },
  gone: { label: "agent stopped", title: "The agent's session has ended. Run /mex again to continue the review." },
  silent: { label: "agent away", title: "The agent has not been heard of for a while: it is not writing and not running mex wait." },
};

const GRILL_AGENT_TITLE: Record<AgentState, string> = {
  working: "The agent is looking for open questions.",
  waiting: "The agent is waiting for you to finish.",
  gone: "The agent's session has ended. Run /mex:grill again to continue.",
  silent: AGENT_STATUS.silent.title,
};

function RoundPicker() {
  const review = useReview();
  const location = useLocation();
  const navigate = useNavigate();
  // Aspects differ between rounds, so switching keeps only the page kind.
  const page = () => ["/code", "/decisions"].find((p) => location.pathname.startsWith(p)) ?? "/";
  const go = (id: string) => navigate(review.link(page(), id));
  return (
    <Show when={(review()?.rounds.length ?? 0) > 1 && review()}>
      {(r) => (
        <select class="round-picker" value={r().round.id} onChange={(e) => go(e.currentTarget.value)} title="Rounds of this review">
          <For each={[...r().rounds].reverse()}>{(round) => <option value={round.id}>{roundLabel(round)}</option>}</For>
        </select>
      )}
    </Show>
  );
}

export function roundLabel(round: RoundInfo): string {
  const n = (id: string) => Number(id);
  return round.kind === "incremental" ? `Round ${n(round.id)} · since round ${n(round.since!)}` : `Round ${n(round.id)} · whole change`;
}
