/* @refresh reload */
import { render } from "solid-js/web";
import { Router, Route } from "@solidjs/router";
import { App } from "./App.tsx";
import { MainPage } from "./pages/MainPage.tsx";
import { AspectPage } from "./pages/AspectPage.tsx";
import { CodePage } from "./pages/CodePage.tsx";

render(
  () => (
    <Router root={App}>
      <Route path="/" component={MainPage} />
      <Route path="/aspects/:id" component={AspectPage} />
      <Route path="/code" component={CodePage} />
    </Router>
  ),
  document.getElementById("root")!,
);
