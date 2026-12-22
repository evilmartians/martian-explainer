import type http from "node:http";
import { tmpdir } from "node:os";
import { statSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { parseAnchor } from "../core/anchor.ts";
import { MEDIA_DIR, MEDIA_URL } from "../core/aspect.ts";
import { BREADCRUMBS_DIR } from "../core/breadcrumbs.ts";
import { loadDecisions } from "../core/decisions.ts";
import { imageType } from "../core/image.ts";
import { ProjectFiles } from "../core/projectFiles.ts";
import { nameSlices, readProposal } from "../core/proposal.ts";
import { listRounds, projectDirOf, roundSource, targetKind } from "../core/review.ts";
import { replyParts, sliceNumber } from "../core/slice.ts";
import { SliceRenderer, type ParsedPage } from "../core/slicePages.ts";
import { blobSize, readBlob } from "../core/source.ts";
import { THREADS_FILE } from "../core/threads.ts";
import type { AgentEvent, AgentState, Anchor, Draft, InRound, ProjectFile, SlicePage, SlicesState, Thread, ThreadsState } from "../core/types.ts";
import { readViewed, setViewed, setViewedLines } from "../core/viewed.ts";
import { AgentWatch } from "./agentWatch.ts";
import { AGENTS } from "./agents.ts";
import { Answerer } from "./answerer.ts";
import { Comments, HttpError } from "./comments.ts";
import { Explainer } from "./explainer.ts";
import { GRILL_BRIEF } from "./grill/brief.ts";
import { GrillComments } from "./grill/comments.ts";
import { grillRoute } from "./grill/routes.ts";
import { json, readJson, requireText, serveMedia } from "./http.ts";
import { SavedState, type OpenedBy, type ReviewState } from "./reviewState.ts";
import { TargetState } from "./targetState.ts";
import { SseHub } from "./updates.ts";

export interface OpenReviewOptions {
  /** Target directory: the rounds of one review (`.mex/reviews/<target>`). */
  reviewDir: string;
  /** Somebody opens the review (see `open`). Absent: it goes on as `state.json` has it. */
  openedBy?: OpenedBy;
  /** See `FINISH_GRACE_MS`; shorter in tests. */
  finishGraceMs?: number;
  /** The review is finished and the agent will not come to stop the server. */
  onAbandoned?: () => void;
}

/**
 * After "Finish review" the agent takes the `finished` event and runs `mex stop`.
 * When no `mex wait` has taken the event for this long, nobody will, and the
 * server closes itself. Long enough for an agent that is in the middle of
 * answering a comment or of writing an aspect to come back to `mex wait`.
 */
const FINISH_GRACE_MS = 5 * 60_000;

/** A slice being written reaches the UI at most this often. */
const SLICE_DRAFT_INTERVAL_MS = 400;

/** Another value of one of these needs new sessions. */
const SESSION_OPTIONS = ["agent", "answerModel", "explainModel"] as const;

/** What changes in the state of a review that is opened: it is not finished any more, and has the agent that opens it. */
function reopened(state: ReviewState, by: OpenedBy): Partial<ReviewState> {
  const { agent, agentPid, answerModel, explainModel } = by;
  return { finished: undefined, ...(agent ? { agent, agentPid, answerModel, explainModel } : {}) };
}

/**
 * One review (or grill) that is open: everything the server keeps for it, and
 * its routes. The latest round is live: comments go to it and the agent's
 * `mex wait` reads from it. Earlier rounds are read-only.
 */
export class OpenReview {
  readonly dir: string;
  private projectDir: string | null;
  /** A target is a review or a grill (`/mex:grill`, see server/grill/) for good. */
  private grill: boolean;
  private target: TargetState;
  private updates = new SseHub();
  private comments = new Map<string, Comments>();
  private saved: SavedState;
  private answerer: Answerer | null = null;
  /** Writes the slices: the written ones are files of the round, the rest are its jobs. */
  private explainer: Explainer | null = null;
  private slicesTimer: NodeJS.Timeout | null = null;
  /** The files of the project that the pages show: highlighted once, and again when they change. */
  private projectFiles: ProjectFiles;
  /**
   * The written pages by round as their files have them; anew after any change of the review's files.
   * What they show of the project (the lines of `@code`) is added on every request, so it is never stale.
   */
  private savedSlices = new Map<string, { stamp: number; pages: Promise<ParsedPage[]> }>();
  // Any change of the review's files is the agent's doing: comments and viewed marks are not watched.
  private agent: AgentWatch;
  private shownAgentState: AgentState;
  private ticker: NodeJS.Timeout;
  private decisions: { close: () => void } | null;
  private closing = new AbortController();

  constructor(opts: OpenReviewOptions) {
    this.dir = opts.reviewDir;
    this.projectDir = projectDirOf(this.dir);
    this.grill = targetKind(this.dir) === "grill";
    this.target = new TargetState(this.dir);
    this.projectFiles = new ProjectFiles(this.dir);
    this.saved = new SavedState(this.dir);
    if (opts.openedBy) this.saved.set(reopened(this.saved.get(), opts.openedBy));
    this.agent = new AgentWatch({ pid: this.saved.get().agentPid });
    this.startSessions();
    this.target.onChange(() => {
      this.agent.work();
      this.savedSlices.clear();
      this.updates.broadcast("reload", {});
    });
    this.target.onSlices(() => {
      this.savedSlices.clear();
      this.writeProposed();
      this.updates.broadcast("slices", {});
    });
    // Nothing tells the server that the agent has exited or gone silent, so it looks.
    this.shownAgentState = this.agentState();
    /** When the review was last seen unfinished, or loaded. */
    let since = Date.now();
    this.ticker = setInterval(() => {
      const now = this.agentState();
      // The agent that would run `mex stop` has exited, or never came for the event. Looked at
      // on every tick and not once at the finish: the agent may exit, or prove to be alive, after it.
      const { finished } = this.saved.get();
      if (finished && (this.agent.exited() || (!finished.taken && Date.now() - since > (opts.finishGraceMs ?? FINISH_GRACE_MS)))) return opts.onAbandoned?.();
      if (!finished) since = Date.now();
      if (now === this.shownAgentState) return;
      this.shownAgentState = now;
      this.updates.broadcast("threads", {});
    }, 2_000);
    this.ticker.unref();
    this.decisions = watchDecisions(this.projectDir, () => this.updates.broadcast("decisions", {}));
  }

  /**
   * An agent, or the user, opens the review again. A finished one is taken up
   * where it was left, and another agent takes over from the one before. Opened
   * with no agent named, it keeps the one it has.
   */
  open(by: OpenedBy) {
    const before = this.saved.get();
    this.saved.set(reopened(before, by));
    this.agent.register(this.saved.get().agentPid);
    if (before.finished || SESSION_OPTIONS.some((o) => before[o] !== this.saved.get()[o])) {
      this.stopSessions();
      // Loaded again: the questions left without an answer go to the new sessions.
      for (const c of this.comments.values()) c.close();
      this.comments.clear();
      this.startSessions();
      this.updates.broadcast("slices", {});
    }
    this.updates.broadcast("threads", {});
  }

  /**
   * Starts what works for the reviewer: comments are answered by a headless
   * session of the agent running the review, streamed into the thread (see
   * answerer.ts), and the slices (the ones the agent names and the ones asked
   * for with "+") are each written by another one (see explainer.ts). With no
   * agent, comments are answered by the agent's own `mex wait` loop, and there
   * are no slices. A finished review needs none of it.
   */
  private startSessions() {
    const { agent, answerModel, explainModel, finished, asked } = this.saved.get();
    const open = agent ? AGENTS[agent] : undefined;
    if (!open || finished) return;
    const round = listRounds(this.dir).at(-1);
    if (this.projectDir) {
      this.answerer = new Answerer({
        open,
        reviewDir: this.dir,
        projectDir: this.projectDir,
        model: answerModel,
        log: path.join(tmpdir(), `mex-answerer-${process.pid}.log`),
        brief: this.grill ? GRILL_BRIEF : undefined,
      });
    }
    this.explainer = new Explainer({
      open,
      reviewDir: this.dir,
      // A fixture has no project, only the changed files of each round.
      cwd: (round) => roundSource(this.dir, round)?.dir ?? this.dir,
      model: explainModel,
      log: path.join(tmpdir(), `mex-explainer-${process.pid}.log`),
      // Only of the round being reviewed: a past one is read-only.
      asked: asked?.filter((a) => a.round === round),
      onAsked: (asked) => this.saved.set({ asked: asked.length > 0 ? asked : undefined }),
      onSaved: () => this.savedSlices.clear(),
      onChange: () => {
        if (this.closing.signal.aborted) return;
        this.slicesTimer ??= setTimeout(() => {
          this.slicesTimer = null;
          this.updates.broadcast("slices", {});
        }, SLICE_DRAFT_INTERVAL_MS);
      },
    });
    this.writeProposed();
    if (!round) return;
    // The questions an earlier server left without an answer.
    this.live();
    // The reviewer may comment on the code while the aspects are still being
    // written, so the answerer gets ready at once and not at the first comment.
    this.answerer?.warm(round);
  }

  private stopSessions() {
    this.answerer?.stop();
    this.explainer?.stop();
    this.answerer = this.explainer = null;
  }

  /** Why the server has to stay up for this review; undefined when nobody needs it. */
  inUse(): string | undefined {
    return this.updates.size > 0 ? "a page is open" : undefined;
  }

  /** Ends all that runs for the review: sessions, watches, timers, and the requests that wait. */
  close() {
    this.closing.abort();
    this.stopSessions();
    this.target.close();
    this.decisions?.close();
    clearInterval(this.ticker);
    if (this.slicesTimer) clearTimeout(this.slicesTimer);
    for (const c of this.comments.values()) c.close();
    this.updates.close();
  }

  private latest(): string {
    const id = listRounds(this.dir).at(-1);
    if (!id) throw new HttpError(404, "no rounds yet");
    return id;
  }

  private commentsOf(round: string): Comments {
    let c = this.comments.get(round);
    if (!c) {
      const dir = path.join(this.dir, round);
      const { finished, more } = this.saved.get();
      const opts = { finished: finished?.round === round };
      const mine: Comments = this.grill ? new GrillComments(dir, { ...opts, more }) : new Comments(dir, opts);
      this.comments.set(round, (c = mine));
      mine.onChange(() => {
        if (this.grill) this.saved.set({ more: mine.state().findingMore });
        this.updates.broadcast("threads", {});
      });
      c.onDraft((draft) => this.updates.broadcast("draft", { ...draft, round } satisfies InRound<Draft>));
      if (round === this.latest()) this.answerer?.attach(c, round);
    }
    return c;
  }

  private live(): Comments {
    return this.commentsOf(this.latest());
  }

  private roundParam(url: URL): string {
    const round = url.searchParams.get("round") || this.latest();
    if (!listRounds(this.dir).includes(round)) throw new HttpError(404, `no round ${round}`);
    return round;
  }

  private agentState(): AgentState {
    const c = listRounds(this.dir).length > 0 ? this.live() : null;
    return this.agent.state({ waiting: c?.agentWaiting() ?? false, lastWait: c?.waitedAt() ?? 0 });
  }

  /** Why no slice of the round being reviewed is written, when none is. */
  private unwritten(): string | undefined {
    if (this.live().state().finished) return "the review is finished";
    if (!this.explainer) return `a slice needs an agent to write it: run \`mex serve --agent <${Object.keys(AGENTS).join("|")}>\``;
    // A project to look into, or a fixture's snapshot of one.
    if (!roundSource(this.dir, this.latest())) return "there is no project to write a slice from";
  }

  /** Only of the round being reviewed. */
  private canAsk(round: string): boolean {
    return round === this.latest() && !this.unwritten();
  }

  /** The slices the agent named for the live round are written from the moment they are named. */
  private writeProposed() {
    const round = listRounds(this.dir).at(-1);
    if (this.explainer && round && this.canAsk(round)) this.explainer.propose(round);
  }

  private async slices(round: string): Promise<SlicesState> {
    const renderer = new SliceRenderer(this.dir, round, (await this.target.get(round, false)).diff, this.projectFiles);
    // The jobs first: one that is saved and dropped while the files are read is then in neither list
    // only if it is taken out of this one, which happens when the files have it.
    const jobs = this.explainer?.pending(round) ?? [];
    const proposed = readProposal(path.join(this.dir, round)).slices.map((p) => p.id);
    // A page may show a conversation (`@thread`): the round's threads are part of what it was parsed from.
    const stamp = statSync(path.join(this.dir, round, THREADS_FILE), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    let parsed = this.savedSlices.get(round);
    if (parsed?.stamp !== stamp) {
      const pages = renderer.parsed();
      this.savedSlices.set(round, (parsed = { stamp, pages }));
      pages.catch(() => this.savedSlices.delete(round));
    }
    const saved = await Promise.all((await parsed.pages).map((page) => renderer.shown(page)));
    const pending = await Promise.all(
      jobs
        .filter((job) => !saved.some((p) => p.id === job.id))
        .map(async (job): Promise<SlicePage> => {
          const { title, refs, body } = replyParts(job.reply, true);
          return {
            id: job.id,
            title: title || job.title || job.question,
            question: job.question,
            status: job.status,
            activity: job.activity,
            error: job.error,
            // What a failed one named is not a slice's diff: those changes are for "Other".
            refs: job.status === "failed" ? [] : refs,
            proposed: proposed.includes(job.id),
            details: await renderer.body(job.id, body),
          };
        }),
    );
    // By number: the slices the agent named come first, as it named them.
    const pages = [...saved, ...pending].sort((a, b) => sliceNumber(a.id) - sliceNumber(b.id));
    return { round, canAsk: this.canAsk(round), pages };
  }

  /** Answers a request to one of the review's routes; false when it is not one of them. */
  async handle(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<unknown> {
    const route = `${req.method} ${url.pathname}`;
    const threadMatch = url.pathname.match(/^\/api\/threads\/(\d+)\/(messages|answer)$/);
    const retryMatch = url.pathname.match(/^\/api\/slices\/([^/]+)\/retry$/);
    const full = url.searchParams.get("full") === "1";

    if (url.pathname.startsWith("/api/grill")) {
      const grilled = this.live();
      if (!(grilled instanceof GrillComments)) throw new HttpError(400, "not a grill: one is started with `mex grill`");
      const result = await grillRoute(route, () => readJson(req), { comments: grilled, roundDir: path.join(this.dir, this.latest()), agentWorks: () => this.agent.work() });
      if (result !== undefined) return json(res, result);
    }
    if (route === "GET /api/review") return json(res, await this.target.get(this.roundParam(url), full));
    if (route === "GET /api/updates") return this.updates.subscribe(req, res);
    if (route === "GET /api/decisions") return json(res, await loadDecisions(this.dir, this.roundParam(url)));
    if (route === "GET /api/slices") return json(res, await this.slices(this.roundParam(url)));
    if (route === "POST /api/slices" || (req.method === "POST" && retryMatch)) {
      // The body first: the checks below then hold at the moment the slice is started, with nothing awaited between.
      const question = retryMatch ? "" : requireText((await readJson<{ question: string }>(req)).question);
      const reason = this.unwritten();
      if (!this.explainer || reason) throw new HttpError(409, reason ?? "");
      const job = retryMatch ? this.explainer.retry(this.latest(), decodeURIComponent(retryMatch[1])) : this.explainer.ask(this.latest(), question);
      if (!job) throw new HttpError(404, "no such slice");
      this.updates.broadcast("slices", {});
      return json(res, { id: job.id });
    }
    if (route === "POST /api/slices/named") {
      // `mex slices`: named here, not by the CLI, so a named slice gets a number after the ones being written.
      const { source } = await readJson<{ source: unknown }>(req);
      const round = this.latest();
      let named;
      try {
        named = nameSlices(this.dir, round, typeof source === "string" ? source : "", (this.explainer?.pending(round) ?? []).map((job) => job.id));
      } catch (err) {
        throw new HttpError(409, (err as Error).message);
      }
      this.writeProposed();
      this.updates.broadcast("slices", {});
      return json(res, { round, slices: named.slices, unwritten: this.unwritten() });
    }
    if (route === "GET /api/file") {
      // A file of the project, for the pane beside a slice's page; `ProjectFiles` says which may be shown.
      const file = url.searchParams.get("path") ?? "";
      const lines = await this.projectFiles.lines(this.roundParam(url), file);
      if (!lines) return json(res, { error: "no such file in the project" }, 404);
      return json(res, { path: file, lines } satisfies ProjectFile);
    }
    if (route === "GET /api/source") {
      const source = await this.target.source(this.roundParam(url), full, url.searchParams.get("path") ?? "");
      if (source === "not in the diff") return json(res, { error: source }, 404);
      if (!source) return json(res, { error: "the file no longer matches the diff" }, 409);
      return json(res, source);
    }
    if (route === "GET /api/blob" || route === "HEAD /api/blob") {
      // An image of the diff, before (`side=old`) or after the change. Only what the diff itself names is served.
      // HEAD tells the page the file's size, which an <img> cannot.
      const round = this.roundParam(url);
      const review = await this.target.get(round, full);
      const file = ((full && review.fullDiff) || review.diff).find((f) => f.path === url.searchParams.get("path"));
      const old = url.searchParams.get("side") === "old";
      const id = old ? file?.oldBlob : file?.newBlob;
      const type = file && imageType(old ? file.oldPath : file.path);
      const roundDir = path.join(this.dir, round);
      // HEAD asks git for the size alone, not for the content.
      const blob = id && type && req.method === "GET" ? await readBlob(roundDir, this.projectDir, id) : null;
      const size = blob ? blob.length : id && type && req.method === "HEAD" ? await blobSize(roundDir, this.projectDir, id) : null;
      if (size === null) return json(res, { error: "no such image" }, 404);
      // A URL that names the content (`v=<id>`) always answers with the same bytes.
      const cache = url.searchParams.get("v") === id ? "private, max-age=31536000, immutable" : "no-cache";
      // An SVG opened by its URL is a document: the sandbox keeps a script in it from running on this origin.
      res.writeHead(200, { "Content-Type": type!, "Content-Length": size, "Cache-Control": cache, "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
      return res.end(blob ?? undefined);
    }
    if (route === "GET /api/threads") {
      const round = this.roundParam(url);
      const own = this.commentsOf(round).state();
      const readOnly = round !== this.latest();
      // `finished` is about the review, not the round asked for: it is finished from any round, and a past round's own flag is history.
      return json(res, { ...own, round, agentConnected: this.live().agentConnected(), agent: this.agentState(), finishTaken: !!this.saved.get().finished?.taken, finished: this.live().state().finished, readOnly } satisfies ThreadsState);
    }
    if (route === "POST /api/threads") {
      const body = await readJson<{ anchor: unknown; text: string }>(req);
      let anchor: Anchor;
      try {
        anchor = parseAnchor(body.anchor);
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
      const round = this.latest();
      return json(res, { ...this.commentsOf(round).comment(requireText(body.text), { anchor }), round } satisfies InRound<Thread>);
    }
    if (req.method === "POST" && threadMatch) {
      const id = Number(threadMatch[1]);
      const body = await readJson<{ text: string }>(req);
      if (threadMatch[2] === "answer") this.agent.work();
      const thread =
        threadMatch[2] === "messages"
          ? this.live().comment(requireText(body.text), { threadId: id })
          : this.live().answer(id, requireText(body.text));
      return json(res, thread);
    }
    if (route === "GET /api/viewed") return json(res, readViewed(path.join(this.dir, this.roundParam(url))));
    if (route === "POST /api/viewed") {
      const body = await readJson<{ keys: unknown; viewed: unknown }>(req);
      const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === "string" && !!k) : [];
      if (keys.length === 0) throw new HttpError(400, "keys are required");
      const viewed = setViewed(path.join(this.dir, this.roundParam(url)), keys, body.viewed === true);
      this.updates.broadcast("viewed", {});
      return json(res, viewed);
    }
    if (route === "POST /api/viewed/lines") {
      const body = await readJson<{ file: unknown; lines: unknown; viewed: unknown }>(req);
      const lines = Array.isArray(body.lines) ? body.lines.filter((l): l is string => typeof l === "string" && /^(old|new):\d+$/.test(l)) : [];
      if (typeof body.file !== "string" || !body.file || lines.length === 0) throw new HttpError(400, "file and lines are required");
      const viewed = setViewedLines(path.join(this.dir, this.roundParam(url)), body.file, lines, body.viewed === true);
      this.updates.broadcast("viewed", {});
      return json(res, viewed);
    }
    if (route === "POST /api/finish") {
      const body = await readJson<{ note?: unknown }>(req);
      const round = this.latest();
      // Before the agent hears of it, which may be at once. What it has taken it is not asked to take again.
      const { finished } = this.saved.get();
      this.saved.set({ finished: { round, at: new Date().toISOString(), taken: !!finished?.taken } });
      this.live().finish(typeof body.note === "string" ? body.note : undefined);
      this.answerer?.stop();
      this.explainer?.stop();
      this.updates.broadcast("slices", {});
      // The agent that takes the `finished` event runs `mex stop`; the interval above closes the server when there is none.
      return json(res, { ok: true });
    }
    if (route === "POST /api/agent") {
      // `mex serve` found this server running.
      this.open(await readJson<OpenedBy>(req));
      return json(res, { ok: true });
    }
    if (route === "GET /api/wait") {
      const timeout = Number(url.searchParams.get("timeout") ?? 50_000);
      const comments = this.live();
      // The agent has written the aspects and listens: the answerer gets a session that knows them.
      this.answerer?.warm(this.latest());
      const gone = new AbortController();
      res.on("close", () => gone.abort());
      this.closing.signal.addEventListener("abort", () => gone.abort(), { signal: gone.signal });
      const event = await comments.wait(timeout, gone.signal);
      // The agent's `mex wait` went away (interrupted or killed) while waiting.
      if (gone.signal.aborted) {
        comments.undeliver(event);
        // Not when it was the review that is closing: that `mex wait` is still there.
        if (!res.destroyed) json(res, { type: "timeout" } satisfies AgentEvent);
        return;
      }
      const { finished } = this.saved.get();
      if (event.type === "finished" && finished && !finished.taken) {
        this.saved.set({ finished: { ...finished, taken: true } });
        this.updates.broadcast("threads", {});
      }
      return json(res, event);
    }
    if (req.method === "GET" && url.pathname.startsWith(MEDIA_URL)) {
      // /api/media/<round>/<name>: the media of that round
      const [round, ...name] = decodeURIComponent(url.pathname.slice(MEDIA_URL.length)).split("/");
      if (!listRounds(this.dir).includes(round)) return json(res, { error: `no round ${round}` }, 404);
      return serveMedia(path.join(this.dir, round, MEDIA_DIR), name.join("/"), req, res);
    }
    return false;
  }
}

/**
 * The agent appends to the decision log while the review is open, and its
 * first decision creates the log directory. So the watch is on `.mex/`, which
 * holds the reviews and always exists here, and reacts only to changes under
 * `breadcrumbs/`. The fixtures' snapshot never changes.
 */
function watchDecisions(projectDir: string | null, listener: () => void): { close: () => void } | null {
  if (!projectDir) return null;
  const mexDir = path.join(projectDir, path.dirname(BREADCRUMBS_DIR));
  const prefix = path.basename(BREADCRUMBS_DIR);
  let debounce: NodeJS.Timeout | null = null;
  const watcher: FSWatcher = watch(mexDir, { recursive: true }, (_event, file) => {
    // No file name (some platforms): it may be the log, so refetch anyway.
    if (file && file.toString().split(path.sep)[0] !== prefix) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(listener, 150);
  });
  return {
    close: () => {
      watcher.close();
      if (debounce) clearTimeout(debounce);
    },
  };
}
