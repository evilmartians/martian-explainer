import { Show, type JSX } from "solid-js";
import { A } from "@solidjs/router";
import { ReviewProvider, useReview } from "./review.tsx";
import { CommentsProvider, useComments } from "./comments.tsx";
import { serverConnected } from "./events.ts";

export function App(props: { children?: JSX.Element }) {
  return (
    <ReviewProvider>
      <CommentsProvider>
        <Layout>{props.children}</Layout>
      </CommentsProvider>
    </ReviewProvider>
  );
}

function Layout(props: { children?: JSX.Element }) {
  const review = useReview();
  const comments = useComments();
  const finish = () => {
    if (confirm("Finish the review? The agent will close the server.")) void comments.finish();
  };
  return (
    <>
      <header class="topbar">
        <nav class="topbar-nav">
          <A href="/" end activeClass="active">
            Review
          </A>
          <A href="/code" activeClass="active">
            Code
            <Show when={review()}>{(r) => <span class="count">{r().diff.length}</span>}</Show>
          </A>
        </nav>
        <div class="topbar-subject">{review()?.subject}</div>
        <div class="topbar-status">
          <Show when={comments.state()}>
            {(s) => (
              <span class="agent-status" classList={{ connected: s().agentConnected }} title={s().agentConnected ? "The agent is waiting for your comments" : "The agent is not running mex wait"}>
                {s().agentConnected ? "agent connected" : "agent away"}
              </span>
            )}
          </Show>
          <Show when={!comments.state()?.finished}>
            <button class="button" onClick={finish}>
              Finish review
            </button>
          </Show>
        </div>
      </header>
      <Show when={comments.state()?.finished}>
        <div class="banner">Review finished. The agent is closing the server; this page will stop updating.</div>
      </Show>
      <Show when={!serverConnected()}>
        <div class="banner warning">Lost the connection to the mex server. It was closed or timed out; run /mex again to start a new review.</div>
      </Show>
      <main class="page">
        <Show when={!review.error} fallback={<p class="error">Could not load the review: {String(review.error)}</p>}>
          {props.children}
        </Show>
      </main>
    </>
  );
}
