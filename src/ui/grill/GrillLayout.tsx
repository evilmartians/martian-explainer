import { Show } from "solid-js";
import type { AgentState } from "../../core/types.ts";
import { grillQuestions, grillStatus } from "../../core/grill/questions.ts";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { serverConnected } from "../events.ts";
import { ThemePicker } from "../components/ThemePicker.tsx";
import { ArrowRightIcon, CircleCheckFillIcon } from "../icons.tsx";
import { GrillPage } from "./GrillPage.tsx";
import { GrillFinishDialog, openGrillFinishDialog } from "./GrillFinishDialog.tsx";
import { BASE } from "../address.ts";

/**
 * The whole page of a grill (`/mex:grill`), in place of a review's layout
 * (App.tsx): a grill has one page, its questions, so there are no tabs for
 * the code, the decisions or the rounds, and no list of conversations. The
 * bar tells how many questions are settled, what the agent is doing, and
 * finishes the grill.
 */
export function GrillLayout() {
  const review = useReview();
  const comments = useComments();
  const questions = () => grillQuestions(comments.state()?.threads ?? []);
  return (
    <>
      <div class="masthead" classList={{ finished: comments.state()?.finished }}>
        <header class="topbar">
          <nav class="topbar-nav">
            <a href={`${BASE}/`} class="active">
              Questions
              <span class="count" title="Answered, left with no decision or no longer relevant, of all questions">
                {questions().filter((t) => grillStatus(t) !== "open").length}/{questions().length}
              </span>
            </a>
          </nav>
          <div class="topbar-center" />
          <div class="topbar-status">
            <Show when={!comments.state()?.finished && comments.state()}>
              {(s) => (
                <>
                  <Show when={s().streamingOff}>
                    {(reason) => (
                      <span class="streaming-off" title={`Answers come from the agent in the terminal, each in one piece. Streaming them failed several times in a row: ${reason()}`}>
                        answers are not streamed
                      </span>
                    )}
                  </Show>
                  <span class="agent-status" classList={{ [s().agent]: true }} title={AGENT_STATUS[s().agent].title + (s().agent !== "waiting" && s().agentConnected ? " Your messages are still answered." : "")}>
                    {AGENT_STATUS[s().agent].label}
                  </span>
                </>
              )}
            </Show>
            <ThemePicker />
            <Show when={comments.state() && !comments.state()?.finished}>
              <button class="button finish-button" onClick={openGrillFinishDialog}>
                Finish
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
              ? "Grill finished and saved. The server is closed; this page will not update any more."
              : comments.state()?.finishTaken
                ? "Grill finished. The agent is closing the server; this page will stop updating."
                : "Grill finished and saved. The agent has not picked it up yet; if it does not, the server closes itself."}
          </div>
        </Show>
      </div>
      <Show when={!serverConnected() && !comments.state()?.finished}>
        <div class="banner warning">Lost the connection to the mex server. It was closed or timed out; run /mex:grill again to open it with its answers.</div>
      </Show>
      <GrillFinishDialog />
      <main class="page">
        <Show when={!review.error()} fallback={<p class="error">Could not load the grill: {review.error()}</p>}>
          <GrillPage />
        </Show>
      </main>
    </>
  );
}

const AGENT_STATUS: Record<AgentState, { label: string; title: string }> = {
  working: { label: "agent working", title: "The agent is looking for open questions." },
  waiting: { label: "agent connected", title: "The agent is waiting for you to finish." },
  gone: { label: "agent stopped", title: "The agent's session has ended. Run /mex:grill again to continue." },
  silent: { label: "agent away", title: "The agent has not been heard of for a while: it is not writing and not running mex wait." },
};
