import { For } from "solid-js";

/**
 * Shown for an aspect file that does not follow the format (written by hand,
 * or before `mex aspect` checked it): why its text is not on the main page.
 */
export function AspectProblems(props: { problems: string[] }) {
  return (
    <div class="aspect-problems">
      <p>This aspect's file is malformed, so its text is shown only on its own page.</p>
      <ul>
        <For each={props.problems}>{(p) => <li>{p}</li>}</For>
      </ul>
    </div>
  );
}
