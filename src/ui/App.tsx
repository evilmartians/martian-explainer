import { For, Show, createEffect, type JSX } from "solid-js";
import { A, useLocation, useNavigate } from "@solidjs/router";
import { ReviewProvider, useReview } from "./review.tsx";
import { CommentsProvider, useComments } from "./comments.tsx";
import { DecisionsProvider, useDecisions } from "./decisions.tsx";
import { OTHER_NOTE } from "../core/slice.ts";
import { SlicesProvider, sliceOf, slicePath, useSlices } from "./slices.tsx";
import { ViewedProvider, useViewed } from "./viewed.tsx";
import { serverConnected } from "./events.ts";
import { useProgress } from "./progress.ts";
import { FinishDialog, openFinishDialog } from "./components/FinishDialog.tsx";
import { AskDialog, openAskDialog } from "./components/AskDialog.tsx";
import { GrillLayout } from "./grill/GrillLayout.tsx";
import { ThreadsMenu } from "./components/ThreadList.tsx";
import { ThemePicker } from "./components/ThemePicker.tsx";
import type { AgentState, DiffFile, RoundInfo } from "../core/types.ts";
import { ArrowRightIcon, CheckIcon, CircleCheckFillIcon, PlusIcon } from "./icons.tsx";

export function App(props: { children?: JSX.Element }) {
  return (
    <ReviewProvider>
      <CommentsProvider>
        <DecisionsProvider>
          <SlicesProvider>
            <ViewedProvider>
              <Target>{props.children}</Target>
            </ViewedProvider>
          </SlicesProvider>
        </DecisionsProvider>
      </CommentsProvider>
    </ReviewProvider>
  );
}

/** What the target is decides the page around its pages: a grill of an idea (`/mex:grill`) has its own, with one page. */
function Target(props: { children?: JSX.Element }) {
  const review = useReview();
  return (
    <Show when={review()?.round.grill} fallback={<Layout>{props.children}</Layout>}>
      <GrillLayout />
    </Show>
  );
}

function Layout(props: { children?: JSX.Element }) {
  const review = useReview();
  const comments = useComments();
  const decisions = useDecisions();
  const slices = useSlices();
  const progress = useProgress();
  // The tab tells how far the review is, so it can be left in the background while it is written.
  createEffect(() => {
    const p = progress();
    document.title = p ? `[${p.done}/${p.total}${p.stopped ? " stopped" : ""}] ${TITLE}` : TITLE;
  });
  const location = useLocation();
  // Inside a slice the tabs are the slice's own: its page and its part of the diff.
  const scope = () => sliceOf(location.pathname);
  const scoped = () => (scope() === undefined ? undefined : (slices.item(scope()!) ?? { id: scope()!, title: "", diff: [] }));
  return (
    <>
      <div class="masthead" classList={{ finished: comments.state()?.finished }}>
        <header class="topbar">
          <nav class="topbar-nav">
            <Show
              when={scoped()}
              fallback={
                <>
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
                </>
              }
            >
              {(item) => (
                <>
                  <A href={review.link(slicePath(item().id))} end activeClass="active">
                    Review
                  </A>
                  {/* A slice that is its text alone has no part of the diff: the tab stays in its place, but leads nowhere. */}
                  <Show
                    when={item().diff.length > 0}
                    fallback={
                      <span class="nav-disabled" aria-disabled="true" title={item().page?.status === "writing" ? "The slice is being written: its part of the diff is not known yet" : "This slice has no part of the diff"}>
                        Code
                      </span>
                    }
                  >
                    <A href={review.link(slicePath(item().id, true))} activeClass="active">
                      Code
                      <span class="count">{item().diff.length}</span>
                    </A>
                  </Show>
                </>
              )}
            </Show>
            {/* Until the review has slices there is no ribbon, and "+" (ask for the first one) is here. */}
            <Show when={slices()?.canAsk && slices.items().length === 0}>
              <button class="icon-button nav-ask" title={ASK_TITLE} aria-label="Ask a question" onClick={openAskDialog}>
                <PlusIcon />
              </button>
            </Show>
          </nav>
          {/* In the true middle of the page, whatever the sides hold (the bar is a grid of two equal sides around it). */}
          <div class="topbar-center">
            <RoundPicker />
            <ThreadsMenu />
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
                  <span class="agent-status" classList={{ [s().agent]: true }} title={AGENT_STATUS[s().agent].title + (s().agent !== "waiting" && s().agentConnected ? " Your comments are still answered." : "")}>
                    {AGENT_STATUS[s().agent].label}
                  </span>
                </>
              )}
            </Show>
            <ThemePicker />
            {/* On a past round too: the review is finished as a whole, whatever round is being read. */}
            <Show when={comments.state() && !comments.state()?.finished}>
              <button class="button finish-button" onClick={openFinishDialog}>
                Finish review
                <ArrowRightIcon />
              </button>
            </Show>
          </div>
        </header>
        <SliceRibbon />
        <Show when={comments.state()?.finished}>
          <div class="banner finished">
            <CircleCheckFillIcon class="finished-icon" />
            {/* Only what is known: whether the agent took the event, and whether the server still answers. */}
            {!serverConnected()
              ? "Review finished and saved. The server is closed; this page will not update any more."
              : comments.state()?.finishTaken
                ? "Review finished. The agent is closing the server; this page will stop updating."
                : "Review finished and saved. The agent has not picked it up yet; if it does not, the server closes itself."}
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
        <div class="banner warning">Lost the connection to the mex server. It was closed or timed out; run /mex again to start a new review.</div>
      </Show>
      <FinishDialog />
      <AskDialog />
      <main class="page">
        <Show when={!review.error()} fallback={<p class="error">Could not load the review: {review.error()}</p>}>
          {props.children}
        </Show>
      </main>
    </>
  );
}

const TITLE = "martian explainer";
const ASK_TITLE = "Ask a question: the agent answers it with a slice of the review, a page of its own with the part of the change it is about";

/**
 * The ribbon under the top bar: the change in full and its slices, one of them being the scope of the
 * tabs above. There only when the round has slices: the ones the agent named for a change with
 * separate parts, and the ones asked for with "+". Going to another scope keeps the kind of page:
 * from the code to the code. An item whose diff the reviewer has been through, every file of it, has a check.
 */
function SliceRibbon() {
  const review = useReview();
  const slices = useSlices();
  const viewed = useViewed();
  // The whole change is being written too while its aspects are: in a slice the "Review" tab does not say so.
  const progress = useProgress();
  const writing = () => !!progress() && !progress()!.stopped;
  const location = useLocation();
  const scope = () => sliceOf(location.pathname);
  const onCode = () => /^\/code$|^\/slices\/[^/]+\/code$/.test(location.pathname);
  const done = (diff: DiffFile[]) => diff.length > 0 && diff.every(viewed.isViewed);
  return (
    <Show when={slices.items().length > 0}>
      <nav class="slice-ribbon" aria-label="Slices of the change">
        <A class="slice-item" activeClass="in-route" inactiveClass="off-route" classList={{ active: scope() === undefined }} href={review.link(onCode() ? "/code" : "/")} title={writing() ? "The whole change: the agent is writing its aspects" : "The whole change"}>
          <Show when={writing()}>
            <span class="spinner" aria-hidden="true" />
          </Show>
          Full
          <Show when={done(review()?.diff ?? [])}>
            <span class="slice-done" title="Every file of the change is viewed" aria-label="Viewed">
              <CheckIcon />
            </span>
          </Show>
        </A>
        <For each={slices.items()}>
          {(item) => (
            <A
              class="slice-item"
              activeClass="in-route"
              inactiveClass="off-route"
              classList={{ active: scope() === item.id }}
              href={review.link(slicePath(item.id, onCode() && item.diff.length > 0))}
              title={item.page?.question ?? OTHER_NOTE}
            >
              <Show when={item.page?.status === "writing"}>
                <span class="spinner" aria-hidden="true" />
              </Show>
              <span class="slice-title" classList={{ failed: item.page?.status === "failed" }}>
                {item.title}
              </span>
              <Show when={done(item.diff)}>
                <span class="slice-done" title="Every file of the slice is viewed" aria-label="Viewed">
                  <CheckIcon />
                </span>
              </Show>
            </A>
          )}
        </For>
        <Show when={slices()?.canAsk}>
          <button class="icon-button slice-ask" title={ASK_TITLE} aria-label="Ask a question" onClick={openAskDialog}>
            <PlusIcon />
          </button>
        </Show>
      </nav>
    </Show>
  );
}

const AGENT_STATUS: Record<AgentState, { label: string; title: string }> = {
  working: { label: "agent working", title: "The agent is writing the review." },
  waiting: { label: "agent connected", title: "The agent is waiting for your comments." },
  gone: { label: "agent stopped", title: "The agent's session has ended. Run /mex again to continue the review." },
  silent: { label: "agent away", title: "The agent has not been heard of for a while: it is not writing and not running mex wait." },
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
