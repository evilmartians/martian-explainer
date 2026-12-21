import { For, Match, Show, Switch } from "solid-js";
import { A, useLocation } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { Diff, fileAnchor } from "./Diff.tsx";
import { CommentThread } from "./CommentThread.tsx";
import { isSliceId } from "../../core/slice.ts";
import { anchorQuote, describeAnchor } from "../../core/anchor.ts";
import type { CodeLine, DetailsBlock, DiffRef, Thread, ThreadRef } from "../../core/types.ts";

/** The text of an aspect's details or of a slice's page: prose with the diffs, code and threads it refers to in between. */
export function Details(props: { blocks: DetailsBlock[] }) {
  return (
    <For each={props.blocks}>
      {(block) => (
        <Switch>
          <Match when={block.type === "html" && block}>{(b) => <div class="prose" innerHTML={b().html} />}</Match>
          <Match when={block.type === "thread" && block}>{(b) => <ThreadRefBlock at={b().ref} thread={b().thread} />}</Match>
          <Match when={block.type === "diff" && block}>
            {(b) => (
              <Show when={b().file} fallback={<MissingRef kind="diff" at={b().ref} />}>
                {(file) => <Diff file={file()} embedded />}
              </Show>
            )}
          </Match>
          <Match when={block.type === "code" && block}>
            {(b) => (
              <Show when={b().lines} fallback={<MissingRef kind="code" at={b().ref} />}>
                {(lines) => <CodeSnippet at={b().ref} lines={lines()} />}
              </Show>
            )}
          </Match>
        </Switch>
      )}
    </For>
  );
}

/** `?file=` (and `?lines=`) of the current page: on a slice's page it opens the file beside the text (see SlicePage). */
export function FileLink(props: { file: string; lines?: string; class?: string }) {
  const location = useLocation();
  const href = () => {
    const q = new URLSearchParams(location.search);
    q.set("file", props.file);
    if (props.lines) q.set("lines", props.lines);
    else q.delete("lines");
    return `${location.pathname}?${q}`;
  };
  return (
    <A class={`file-link ${props.class ?? ""}`} href={href()} noScroll title="Open the file beside the page">
      {props.file}
    </A>
  );
}

const rangeOf = (ref: DiffRef) => (ref.from !== undefined ? `:${ref.from}${ref.to !== ref.from ? `-${ref.to}` : ""}` : "");

// `ref` is not a name for these props: on a component Solid makes it a callback for the element.
function MissingRef(props: { kind: "diff" | "code"; at: DiffRef }) {
  return (
    <div class="diff-missing">
      <code>
        @{props.kind} {props.at.path}
        {rangeOf(props.at)}
      </code>{" "}
      {props.kind === "diff" ? "does not match anything in the diff." : "does not match any lines of a file of the project."}
    </div>
  );
}

/**
 * `@code path[:from-to]` of a slice's page: lines of a file as it is now, as long as the page needs them.
 * Read-only: a comment on a line belongs to the diff, and the header leads there when the file is in it.
 */
function CodeSnippet(props: { at: DiffRef; lines: CodeLine[] }) {
  const review = useReview();
  const inDiff = () => review()?.diff.some((f) => f.path === props.at.path);
  const first = () => props.lines[0]?.number;
  const last = () => props.lines.at(-1)?.number;
  return (
    <section class="snippet" data-path={props.at.path} data-unquoted>
      <header class="diff-header">
        <FileLink class="diff-path" file={props.at.path} lines={first() === undefined ? undefined : `${first()}-${last()}`} />
        <span class="muted snippet-range">{first() === last() ? `line ${first()}` : `lines ${first()}–${last()}`}</span>
        <Show when={inDiff()}>
          <A class="diff-open" href={review.link(`/code#${fileAnchor(props.at.path)}`)}>
            Open in Code
          </A>
        </Show>
      </header>
      <table class="diff-table">
        <colgroup>
          <col class="col-num" />
          <col />
        </colgroup>
        <tbody>
          <For each={props.lines}>
            {(line) => (
              <tr class="line">
                <td class="num">{line.number}</td>
                <td class="code" innerHTML={line.html || "\n"} />
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </section>
  );
}

/** `@thread NN/id`: a thread of an earlier round, shown read-only with a link to where it was left. */
function ThreadRefBlock(props: { at: ThreadRef; thread: Thread | null }) {
  const review = useReview();
  const where = (t: Thread) => {
    if (t.anchor.kind === "decision") return { label: `the ${describeAnchor(t.anchor)}`, href: review.link("/decisions", props.at.round) };
    if (t.anchor.kind === "grill") return { label: `the ${describeAnchor(t.anchor)}`, href: review.link("/", props.at.round) };
    if (t.anchor.kind !== "text") {
      // Deleted lines of the whole change are shown only there; a file only the whole change has, the Code page finds itself.
      const whole = t.anchor.kind === "line" && t.anchor.patch === "full" ? "?diff=full" : "";
      return { label: describeAnchor(t.anchor), href: review.link(`/code${whole}#${fileAnchor(t.anchor.file)}`, props.at.round) };
    }
    return { label: "a passage of the review", href: review.link(`${isSliceId(t.anchor.aspect) ? "/slices" : "/aspects"}/${t.anchor.aspect}`, props.at.round) };
  };
  return (
    <Show
      when={props.thread}
      fallback={
        <div class="diff-missing">
          <code>
            @thread {props.at.round}/{props.at.id}
          </code>{" "}
          does not match any comment.
        </div>
      }
    >
      {(t) => (
        <div class="thread-ref">
          <div class="thread-ref-header">
            Comment from round {Number(props.at.round)} on <A href={where(t()).href}>{where(t()).label}</A>
          </div>
          <Show when={anchorQuote(t().anchor)}>{(quote) => <blockquote class="quote">{quote()}</blockquote>}</Show>
          <CommentThread thread={t()} readOnly />
        </div>
      )}
    </Show>
  );
}
