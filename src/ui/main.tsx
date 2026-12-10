/* @refresh reload */
import { Show } from "solid-js";
import { render } from "solid-js/web";
import { Router, Route } from "@solidjs/router";
import { App } from "./App.tsx";
import { MainPage } from "./pages/MainPage.tsx";
import { AspectPage } from "./pages/AspectPage.tsx";
import { CodePage } from "./pages/CodePage.tsx";
import { DecisionsPage } from "./pages/DecisionsPage.tsx";
import { QuestionPage } from "./pages/QuestionPage.tsx";
import { GrillPage } from "./pages/GrillPage.tsx";
import { useReview } from "./review.tsx";
import { watchDiagrams } from "./diagrams.ts";

/** The first page: the aspects of a review, or the questions of a grill. */
const Home = () => {
  const review = useReview();
  return (
    <Show when={review()?.round.grill} fallback={<MainPage />}>
      <GrillPage />
    </Show>
  );
};

render(
  () => (
    <Router root={App}>
      <Route path="/" component={Home} />
      <Route path="/aspects/:id" component={AspectPage} />
      <Route path="/code" component={CodePage} />
      <Route path="/decisions" component={DecisionsPage} />
      <Route path="/questions/:id" component={QuestionPage} />
    </Router>
  ),
  document.getElementById("root")!,
);

watchDiagrams();
