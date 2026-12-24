import { For, Show, createEffect, createMemo, createSignal, untrack } from "solid-js";
import { A } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useDecisions } from "../decisions.tsx";
import { useComments } from "../comments.tsx";
import { fileAnchor } from "../components/Diff.tsx";
import { MarginThreads, useSelectionPopover } from "../components/TextComments.tsx";
import { focusRequest } from "../threadFocus.ts";
import { ChevronRightIcon } from "../icons.tsx";
import type { BreadcrumbSource, DecisionView } from "../../core/types.ts";

/** In the order the filter shows them: the agent's own calls first, they need the closest look. */
const SOURCES: { source: BreadcrumbSource; label: string; title: string }[] = [
  { source: "default", label: "agent's call", title: "The agent decided on its own" },
  { source: "discussed", label: "discussed", title: "The user decided in conversation or while planning" },
  { source: "asked", label: "asked", title: "The user picked an answer when the agent asked" },
  { source: "plan", label: "approved plan", title: "The user approved this plan in plan mode" },
];
const sourceInfo = (source: BreadcrumbSource) => SOURCES.find((s) => s.source === source) ?? { source, label: source, title: "" };

/**
 * Technical decisions: the questions that steered the implementation, as the
 * agent logged them on the reviewed branch (see hosts/local/store/breadcrumbs.ts). Each is
 * a collapsed block with the question on top; expanding it shows the
 * decision and why, the options not taken, the files it shaped and details.
 *
 * A decision can be discussed like the text of an aspect: select any piece of
 * it, or press "Discuss" in an expanded decision for the decision as a whole. The threads sit in the
 * margin beside the decisions.
 */
export function DecisionsPage() {
  const review = useReview();
  const decisions = useDecisions();
  const comments = useComments();
  const [filter, setFilter] = createSignal<BreadcrumbSource | null>(null);
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  const entries = () => decisions()?.entries ?? [];
  // Text selection inside a decision or a thread -> "Comment"/"Explain"/"Rephrase" popover -> a thread in the margin.
  let root: HTMLDivElement | undefined;
  let list: HTMLDivElement | undefined;
  const selection = useSelectionPopover(() => root);
  /** The decision a comment is being written on: it stays listed whatever the filter, or the unsent text would be lost. */
  const composing = () => {
    const q = selection.quoting();
    return q?.kind === "decision" ? q.decision : undefined;
  };
  const shown = createMemo(() => entries().filter((e) => !filter() || e.source === filter() || e.id === composing()));
  const count = (source: BreadcrumbSource) => entries().filter((e) => e.source === source).length;
  const allOpen = () => shown().length > 0 && shown().every((e) => open().has(e.id));
  const toggle = (id: string, isOpen: boolean) => {
    if (open().has(id) === isOpen) return;
    const next = new Set(open());
    isOpen ? next.add(id) : next.delete(id);
    setOpen(next);
  };
  const toggleAll = () => setOpen(allOpen() ? new Set<string>() : new Set(shown().map((e) => e.id)));
  const inDiff = (file: string) => review()?.diff.some((f) => f.path === file) ?? false;

  // A thread being focused (threadFocus.ts) must be on the page: its decision not
  // filtered out, and open, so that the passage it quotes shows. The scrolling is done there.
  createEffect(() => {
    const anchor = focusRequest()?.anchor;
    const entry = anchor?.kind === "decision" && entries().find((e) => e.id === anchor.decision);
    if (!entry) return;
    untrack(() => {
      if (filter() && filter() !== entry.source) setFilter(null);
      toggle(entry.id, true);
    });
  });

  return (
    <Show when={decisions()} fallback={<p class="muted">Loading…</p>}>
      {(d) => (
        <div class="decisions-page">
          <header class="decisions-header">
            <h1>Technical decisions</h1>
            <p class="muted">
              The questions that steered the implementation and how they were answered
              <Show when={d().branch}>
                {(branch) => (
                  <>
                    , as logged on branch <code>{branch()}</code>
                  </>
                )}
              </Show>
              .
            </p>
          </header>

          <Show when={entries().length > 0} fallback={<EmptyState branch={d().branch} />}>
            <div class="decisions-toolbar">
              <div class="decisions-filter" role="group" aria-label="Filter by who decided">
                <button class="chip" classList={{ active: !filter() }} onClick={() => setFilter(null)}>
                  All <span class="count">{entries().length}</span>
                </button>
                <For each={SOURCES.filter((s) => count(s.source) > 0)}>
                  {(s) => (
                    <button
                      class="chip"
                      classList={{ active: filter() === s.source, [`source-${s.source}`]: true }}
                      title={s.title}
                      onClick={() => setFilter(filter() === s.source ? null : s.source)}
                    >
                      {s.label} <span class="count">{count(s.source)}</span>
                    </button>
                  )}
                </For>
              </div>
              <button class="link-button" onClick={toggleAll}>
                {allOpen() ? "Collapse all" : "Expand all"}
              </button>
            </div>

            <div class="with-margin" ref={root}>
              <div class="decisions" ref={list}>
                <For each={shown()}>
                  {(entry) => (
                    <Decision
                      entry={entry}
                      open={open().has(entry.id)}
                      onToggle={(o) => toggle(entry.id, o)}
                      inDiff={inDiff}
                      onDiscuss={comments.readOnly() ? undefined : () => selection.setQuoting({ kind: "decision", decision: entry.id, question: entry.question })}
                    />
                  )}
                </For>
              </div>
              <MarginThreads
                text={() => list}
                aspects={[]}
                decisions={shown().map((e) => e.id)}
                quoting={selection.quoting()}
                onDone={() => selection.setQuoting(null)}
                rerenderKey={shown}
                empty={comments.readOnly() ? "No comments were left." : undefined}
              />
            </div>
            <selection.Popover />
          </Show>
        </div>
      )}
    </Show>
  );
}

function Decision(props: {
  entry: DecisionView;
  open: boolean;
  onToggle: (open: boolean) => void;
  inDiff: (file: string) => boolean;
  /** Starts a thread on the decision as a whole; absent when the round takes no comments. */
  onDiscuss?: () => void;
}) {
  const review = useReview();
  const e = () => props.entry;
  const info = () => sourceInfo(e().source);
  return (
    // `data-decision` and `data-question`: what a text selection inside belongs to (see TextComments.tsx).
    <details
      class="decision"
      classList={{ [`source-${e().source}`]: true }}
      data-decision={e().id}
      data-question={e().question}
      open={props.open}
      onToggle={(ev) => props.onToggle(ev.currentTarget.open)}
    >
      {/* Selecting a piece of the question ends in a click, which must not toggle the decision. */}
      <summary
        onClick={(ev) => {
          const selected = window.getSelection();
          if (selected && !selected.isCollapsed && selected.containsNode(ev.currentTarget, true)) ev.preventDefault();
        }}
      >
        <span class="chevron">
          <ChevronRightIcon />
        </span>
        <span class="decision-question" innerHTML={e().questionHtml} />
        <span class="badge source-badge" data-unquoted title={info().title}>
          {info().label}
        </span>
      </summary>
      <div class="decision-body">
        <Show when={props.onDiscuss}>
          {(discuss) => (
            <button type="button" class="button decision-discuss" data-unquoted title="Discuss this decision as a whole" onClick={() => discuss()()}>
              Discuss
            </button>
          )}
        </Show>
        {/* A plan's answer is its title, which the plan itself shows. */}
        <Show when={e().source !== "plan" || !e().detailsHtml}>
          <Field label="Decision">
            <p class="decision-answer" innerHTML={e().answerHtml} />
          </Field>
        </Show>
        <Show when={e().reasonHtml}>
          {(html) => (
            <Field label="Why">
              <div class="prose" innerHTML={html()} />
            </Field>
          )}
        </Show>
        <Show when={e().alternatives?.length}>
          <Field label="Not chosen">
            <ul class="decision-alternatives">
              <For each={e().alternatives}>
                {(a) => (
                  <li>
                    <span class="alternative-option" innerHTML={a.optionHtml} />
                    <Show when={a.noteHtml}>{(note) => <span class="muted"> — <span innerHTML={note()} /></span>}</Show>
                  </li>
                )}
              </For>
            </ul>
          </Field>
        </Show>
        <Show when={e().files?.length}>
          <Field label="Files">
            <ul class="decision-files">
              <For each={e().files}>
                {(file) => (
                  <li>
                    <Show when={props.inDiff(file)} fallback={<code title="Not changed in this round">{file}</code>}>
                      <A href={review.link(`/code#${fileAnchor(file)}`)}>
                        <code>{file}</code>
                      </A>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Field>
        </Show>
        <Show when={e().detailsHtml}>
          {(html) => (
            <Field label={e().source === "plan" ? "The plan" : "Details"}>
              <div class="prose decision-details" innerHTML={html()} />
            </Field>
          )}
        </Show>
        <p class="decision-meta muted" data-unquoted>
          Logged {formatTime(e().time)}
          <Show when={e().head}>{(head) => <> at <code>{head().slice(0, 7)}</code></>}</Show>
        </p>
      </div>
    </details>
  );
}

function Field(props: { label: string; children: any }) {
  return (
    <section class="decision-field">
      {/* A label of the page, not of the logged decision: not quoted, nor part of the text before a quote. */}
      <h3 data-unquoted>{props.label}</h3>
      {props.children}
    </section>
  );
}

function EmptyState(props: { branch: string | null }) {
  return (
    <div class="decisions-empty">
      <Show
        when={props.branch}
        fallback={
          <>
            <p>This review has no decision log.</p>
            <p class="muted">Decisions are logged per branch, and this round is not of a known branch: for example a PR that is not checked out.</p>
          </>
        }
      >
        {(branch) => (
          <>
            <p>
              No decisions logged on branch <code>{branch()}</code> yet.
            </p>
            <p class="muted">
              The mex-breadcrumbs plugin (alpha) logs them in projects that enable it: <code>claude plugin install mex-breadcrumbs@mex --scope project</code>. With it
              on, they appear here as the agent logs them.
            </p>
          </>
        )}
      </Show>
    </div>
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
