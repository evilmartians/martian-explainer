import { Show, type JSX } from "solid-js";
import { A } from "@solidjs/router";
import { ReviewProvider, useReview } from "./review.tsx";

export function App(props: { children?: JSX.Element }) {
  return (
    <ReviewProvider>
      <Layout>{props.children}</Layout>
    </ReviewProvider>
  );
}

function Layout(props: { children?: JSX.Element }) {
  const review = useReview();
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
      </header>
      <main class="page">
        <Show when={!review.error} fallback={<p class="error">Could not load the review: {String(review.error)}</p>}>
          {props.children}
        </Show>
      </main>
    </>
  );
}
