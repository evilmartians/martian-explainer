/* @refresh reload */
import { render } from "solid-js/web";
import { Router, Route } from "@solidjs/router";
import { App } from "./App.tsx";
import { MainPage } from "./pages/MainPage.tsx";
import { AspectPage } from "./pages/AspectPage.tsx";
import { CodePage } from "./pages/CodePage.tsx";
import { DecisionsPage } from "./pages/DecisionsPage.tsx";
import { QuestionPage } from "./pages/QuestionPage.tsx";
import { watchDiagrams } from "./diagrams.ts";

render(
  () => (
    <Router root={App}>
      <Route path="/" component={MainPage} />
      <Route path="/aspects/:id" component={AspectPage} />
      <Route path="/code" component={CodePage} />
      <Route path="/decisions" component={DecisionsPage} />
      <Route path="/questions/:id" component={QuestionPage} />
    </Router>
  ),
  document.getElementById("root")!,
);

watchDiagrams();
