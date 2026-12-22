/* @refresh reload */
import { render } from "solid-js/web";
import { Router, Route } from "@solidjs/router";
import { App } from "./App.tsx";
import { MainPage } from "./pages/MainPage.tsx";
import { AspectPage } from "./pages/AspectPage.tsx";
import { CodePage } from "./pages/CodePage.tsx";
import { DecisionsPage } from "./pages/DecisionsPage.tsx";
import { SlicePage } from "./pages/SlicePage.tsx";
import { BASE } from "./address.ts";
import { watchDiagrams } from "./diagrams.ts";

render(
  () => (
    <Router base={BASE} root={App}>
      <Route path="/" component={MainPage} />
      <Route path="/aspects/:id" component={AspectPage} />
      <Route path="/code" component={CodePage} />
      <Route path="/decisions" component={DecisionsPage} />
      <Route path="/slices/:id" component={SlicePage} />
      <Route path="/slices/:id/code" component={CodePage} />
    </Router>
  ),
  document.getElementById("root")!,
);

watchDiagrams();
