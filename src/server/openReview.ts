import type http from "node:http";
import { tmpdir } from "node:os";
import { appendFileSync, statSync } from "node:fs";
import path from "node:path";
import type { WebSocket } from "ws";
import { parseAnchor } from "../core/anchor.ts";
import { MEDIA_DIR } from "../core/aspect.ts";
import { loadDecisions } from "../hosts/local/store/decisions.ts";
import { imageType } from "../core/image.ts";
import { ProjectFiles } from "../hosts/local/code/projectFiles.ts";
import { nameSlices, readProposal } from "../hosts/local/store/proposal.ts";
import { listRounds, projectDirOf, roundSource, saveAspect, targetKind } from "../hosts/local/store/rounds.ts";
import { replyParts, sliceNumber } from "../core/slice.ts";
import type { ParsedPage } from "../core/slicePages.ts";
import { readSlicePages, sliceRenderer } from "../hosts/local/store/slicePages.ts";
import { blobSize, readBlob } from "../hosts/local/code/source.ts";
import { THREADS_FILE } from "../hosts/local/store/threads.ts";
import type { AgentEvent, AgentState, Anchor, Draft, InRound, ProjectFile, SlicePage, SlicesState, Thread, ThreadsState } from "../core/types.ts";
import { readViewed, setViewed, setViewedLines } from "../hosts/local/store/viewed.ts";
import { JobRunner } from "../engine/jobs.ts";
import { AgentWatch } from "./agentWatch.ts";
import { AGENTS } from "./agents.ts";
import { Answerer } from "./answerer.ts";
import { Comments, HttpError } from "./comments.ts";
import { Explainer } from "./explainer.ts";
import { GRILL_BRIEF } from "./grill/brief.ts";
import { GrillComments } from "./grill/comments.ts";
import { explainQuestions } from "./grill/explain.ts";
import { grillRoute } from "./grill/routes.ts";
import { json, readJson, requireText, serveMedia } from "./http.ts";
import { SavedState, type OpenedBy, type ReviewState } from "../hosts/local/store/reviewState.ts";
import { TargetState } from "./targetState.ts";
import { Updates } from "./updates.ts";
import { canWake, wakeUp, type WakeRequest } from "./wake.ts";

export interface OpenReviewOptions {
  /** Target directory: the rounds of one review (`.mex/reviews/<target>`). */
  reviewDir: string;
  /** Somebody opens the review (see `open`). Absent: it goes on as `state.json` has it. */
  openedBy?: Opening;
}

/** A slice being written reaches the UI at most this often. */
const SLICE_DRAFT_INTERVAL_MS = 400;
/** How many comments are answered at once, each in a session of its own. */
const ANSWERS_AT_ONCE = 3;
/** An agent that is woken when needed keeps the review open for this long with no page open. */
const WAKE_HOLDS_MS = 12 * 60 * 60_000;
/** What was not written yet when the review was finished says this instead of waiting for ever. */
const STOPPED = "The review was finished before this was written.";
const ANSWERER_LOG = path.join(tmpdir(), `mex-answerer-${process.pid}.log`);
const SESSION_LOGS = { answer: ANSWERER_LOG, question: ANSWERER_LOG, slice: path.join(tmpdir(), `mex-explainer-${process.pid}.log`) };

/** The route of the rounds' media. */
const MEDIA = "/media/";

/** Another value of one of these needs new sessions. */
const SESSION_OPTIONS = ["agent", "answerModel", "explainModel"] as const;

/** Somebody opens a review. */
export interface Opening extends OpenedBy {
  /** It is reviewed again and nothing has changed since: a finish that no agent has heard of is still to be acted on. */
  unchanged?: boolean;
}

/** What changes in the state of a review that is opened: it is not finished any more, and has the agent that opens it. */
function reopened(state: ReviewState, by: Opening): Partial<ReviewState> {
  const { agent, agentPid, answerModel, explainModel } = by;
  const undelivered = by.unchanged && agent && !state.finished?.taken;
  return { ...(undelivered ? {} : { finished: undefined }), ...(agent ? { agent, agentPid, answerModel, explainModel, wake: undefined } : {}) };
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
  private updates = new Updates();
  private comments = new Map<string, Comments>();
  private saved: SavedState;
  private answerer: Answerer | null = null;
  /** Writes the slices: the written ones are files of the round, the rest are its jobs. */
  private explainer: Explainer | null = null;
  private slicesTimer: NodeJS.Timeout | null = null;
  /** The files of the project that the pages show: highlighted once, and again when they change. */
  private projectFiles: ProjectFiles;
  /** What is being written for the reviewer: answers and slices. */
  private jobs!: JobRunner;
  /**
   * The written pages by round as their files have them; anew after any change of the review's files.
   * What they show of the project (the lines of `@code`) is added on every request, so it is never stale.
   */
  private savedSlices = new Map<string, { stamp: number; pages: Promise<ParsedPage[]> }>();
  private agent: AgentWatch;
  private shownAgentState: AgentState;
  private ticker: NodeJS.Timeout;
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
    // Nothing tells the server that the agent has exited or gone silent, so it looks.
    this.shownAgentState = this.agentState();
    this.ticker = setInterval(() => {
      const now = this.agentState();
      if (now === this.shownAgentState) return;
      this.shownAgentState = now;
      this.updates.broadcast("threads", {});
    }, 2_000);
    this.ticker.unref();
    // The server before this one ended before it could tell the agent.
    if (this.saved.get().wake && listRounds(this.dir).length > 0 && this.live().pending()) void this.wakeAgent();
  }

  /**
   * An agent, or the user, opens the review again. A finished one is taken up
   * where it was left, and another agent takes over from the one before. Opened
   * with no agent named, it keeps the one it has.
   */
  open(by: Opening) {
    const before = this.saved.get();
    this.saved.set(reopened(before, by));
    this.agent.register(this.saved.get().agentPid);
    // Whoever opens it may have edited its files by hand.
    this.contentChanged();
    if (before.finished || SESSION_OPTIONS.some((o) => before[o] !== this.saved.get()[o])) {
      this.stopSessions();
      // Loaded again: the questions left without an answer go to the new sessions.
      for (const c of this.comments.values()) c.close();
      this.comments.clear();
      this.startSessions();
      this.updates.broadcast("slices", {});
    } else {
      this.writeProposed();
    }
    this.updates.broadcast("threads", {});
  }

  /**
   * Starts what works for the reviewer: comments are answered by a headless
   * session of the agent running the review, streamed into the thread (see
   * answerer.ts), and the slices (the ones the agent names and the ones asked
   * for with "+") are each written by another one (see explainer.ts). With no
   * agent, comments are answered by the agent's own `mex wait`, and there
   * are no slices. A finished review needs none of it.
   */
  private startSessions() {
    const { agent, answerModel, explainModel, finished, asked } = this.saved.get();
    const open = agent ? AGENTS[agent] : undefined;
    this.jobs = this.newJobs();
    if (!open || finished) return;
    const round = listRounds(this.dir).at(-1);
    if (this.projectDir) {
      this.answerer = new Answerer({
        jobs: this.jobs,
        open,
        reviewDir: this.dir,
        projectDir: this.projectDir,
        model: answerModel,
        log: SESSION_LOGS.answer,
        brief: this.grill ? GRILL_BRIEF : undefined,
      });
    }
    this.explainer = new Explainer({
      jobs: this.jobs,
      open,
      reviewDir: this.dir,
      // A fixture has no project, only the changed files of each round.
      cwd: (round) => roundSource(this.dir, round)?.dir ?? this.dir,
      model: explainModel,
      log: SESSION_LOGS.slice,
      // Only of the round being reviewed: a past one is read-only.
      asked: asked?.filter((a) => a.round === round),
      onAsked: (asked) => this.saved.set({ asked: asked.length > 0 ? asked : undefined }),
      onSaved: () => this.slicesChanged(),
    });
    this.writeProposed();
    if (!round) return;
    // The questions an earlier server left without an answer.
    this.live();
    // The reviewer may comment on the code while the aspects are still being
    // written, so the answerer gets ready at once and not at the first comment.
    this.answerer?.warm(round);
  }

  private newJobs(): JobRunner {
    return new JobRunner({
      // An answer in a grill may change what the other questions are about: they are answered one by one.
      limits: { answer: this.grill ? 1 : ANSWERS_AT_ONCE, question: ANSWERS_AT_ONCE },
      onChange: (job) => {
        if (this.closing.signal.aborted) return;
        if (job.kind === "slice") {
          this.slicesTimer ??= setTimeout(() => {
            this.slicesTimer = null;
            this.updates.broadcast("slices", {});
          }, SLICE_DRAFT_INTERVAL_MS);
          return;
        }
        // The explanation of a question is shown when it is whole.
        if (job.kind === "answer") this.comments.get(job.round)?.progress(Number(job.subject), job.status === "failed" ? null : job);
        if (job.status !== "running") this.updates.broadcast("threads", {});
      },
      onError: (job, err) => {
        const note = `mex: writing the ${job.kind} ${job.round}/${job.subject} failed: ${err instanceof Error ? err.message : err}`;
        console.error(note);
        try {
          appendFileSync(SESSION_LOGS[job.kind], note + "\n");
        } catch {
          // the log is a convenience
        }
      },
    });
  }

  /** The files of a round are not what they were: an aspect was written, or there is a new round. */
  private contentChanged() {
    this.target.changed();
    this.savedSlices.clear();
    this.updates.broadcast("reload", {});
  }

  /** The slices were named, or one was written. */
  private slicesChanged() {
    this.savedSlices.clear();
    this.updates.broadcast("slices", {});
  }

  /** A round was started, or its prompt was changed, by the agent. */
  roundStarted() {
    this.agent.work();
    this.contentChanged();
    this.updates.broadcast("threads", {});
  }

  /** The decision log was written to. */
  decisionsChanged() {
    this.updates.broadcast("decisions", {});
  }

  private stopSessions() {
    this.jobs.stop(STOPPED);
    this.answerer?.stop();
    this.answerer = this.explainer = null;
  }

  /** Tells the agent that has ended its turn to take what there is for it, once: it then runs `mex wait`. */
  private async wakeAgent() {
    const { wake, finished } = this.saved.get();
    if (!wake) return;
    this.saved.set({ wake: undefined });
    const name = path.basename(this.dir);
    const what = finished ? `The user finished ${this.grill ? "the grill" : "the review"} "${name}".` : `There is something for you in ${this.grill ? "the grill" : "the review"} "${name}".`;
    await wakeUp(wake, `[mex] ${what} Run \`mex wait --review ${name}\` again and act on what it prints, as the mex skill says.`).catch((err) => {
      // The page says that the agent has not got it, and what to do.
      console.error(`mex: could not wake the Codex session ${wake.thread}: ${err.message}`);
    });
  }

  /** The agent has ended its turn and is woken when there is something for it. */
  private wakes(): boolean {
    return !!this.saved.get().wake && !this.agent.exited();
  }

  /** Why the review has to stay open; undefined when nobody needs it. */
  inUse(): string | undefined {
    if (this.finished()) return undefined;
    if (this.updates.size > 0) return "a page is open";
    if (listRounds(this.dir).length > 0 && this.live().agentWaiting()) return "the agent is waiting for comments";
    if (this.wakes() && Date.now() - this.saved.get().wake!.at < WAKE_HOLDS_MS) return "the agent is woken when there is something for it";
    if (this.answerer && (this.answerer.working() || this.jobs.working("answer"))) return "a comment is being answered";
    if (this.jobs.working("question")) return "a question is being explained";
    if (this.jobs.working("slice")) return "a slice is being written";
  }

  /** "Finish review" was pressed, and nobody has opened the review since. */
  finished(): boolean {
    return !!this.saved.get().finished;
  }

  /** The agent has got the end of the review. */
  finishTaken(): boolean {
    return !!this.saved.get().finished?.taken;
  }

  /** A page of the review is open: it hears of every change. */
  connect(page: WebSocket) {
    if (this.closing.signal.aborted) return page.close(1001);
    this.updates.add(page);
  }

  /** Ends all that runs for the review: sessions, watches, timers, and the requests that wait. */
  close() {
    this.closing.abort();
    this.stopSessions();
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
      c.onUnheard(() => void this.wakeAgent());
      c.onDraft((draft) => this.updates.broadcast("draft", { ...draft, round } satisfies InRound<Draft>));
      if (round === this.latest() && this.answerer) {
        this.answerer.attach(c, round);
        if (c instanceof GrillComments) explainQuestions(this.answerer, c, round);
      }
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
    return this.agent.state({ waiting: this.wakes() || (c?.agentWaiting() ?? false), lastWait: c?.waitedAt() ?? 0 });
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
    const renderer = sliceRenderer(this.dir, round, (await this.target.get(round, false)).diff, this.projectFiles);
    // The jobs first: one that is saved and dropped while the files are read is then in neither list
    // only if it is taken out of this one, which happens when the files have it.
    const jobs = this.explainer?.pending(round) ?? [];
    const proposed = readProposal(path.join(this.dir, round)).slices.map((p) => p.id);
    // A page may show a conversation (`@thread`): the round's threads are part of what it was parsed from.
    const stamp = statSync(path.join(this.dir, round, THREADS_FILE), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    let parsed = this.savedSlices.get(round);
    if (parsed?.stamp !== stamp) {
      const pages = readSlicePages(this.dir, round, renderer);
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

  /** Answers a request to one of the review's routes, `path` (`/threads`); false when it is not one of them. */
  async handle(req: http.IncomingMessage, res: http.ServerResponse, url: URL, pathname: string): Promise<unknown> {
    const route = `${req.method} ${pathname}`;
    const threadMatch = pathname.match(/^\/threads\/(\d+)\/(messages|answer|retry)$/);
    const retryMatch = pathname.match(/^\/slices\/([^/]+)\/retry$/);
    const full = url.searchParams.get("full") === "1";

    if (pathname.startsWith("/grill")) {
      const grilled = this.live();
      if (!(grilled instanceof GrillComments)) throw new HttpError(400, "not a grill: one is started with `mex grill`");
      const result = await grillRoute(route, () => readJson(req), { comments: grilled, roundDir: path.join(this.dir, this.latest()), agentWorks: () => this.agent.work(), retryExplanation: (id) => !!this.jobs.retry({ kind: "question", round: this.latest(), subject: String(id) }) });
      if (result !== undefined) return json(res, result);
    }
    if (route === "GET /review") return json(res, await this.target.get(this.roundParam(url), full));
    if (route === "GET /decisions") return json(res, await loadDecisions(this.dir, this.roundParam(url)));
    if (route === "GET /slices") return json(res, await this.slices(this.roundParam(url)));
    if (route === "POST /slices" || (req.method === "POST" && retryMatch)) {
      // The body first: the checks below then hold at the moment the slice is started, with nothing awaited between.
      const question = retryMatch ? "" : requireText((await readJson<{ question: string }>(req)).question);
      const reason = this.unwritten();
      if (!this.explainer || reason) throw new HttpError(409, reason ?? "");
      const job = retryMatch ? this.explainer.retry(this.latest(), decodeURIComponent(retryMatch[1])) : this.explainer.ask(this.latest(), question);
      if (!job) throw new HttpError(404, "no such slice");
      this.updates.broadcast("slices", {});
      return json(res, { id: job.id });
    }
    if (route === "POST /slices/named") {
      // `mex slices`: named here, not by the CLI, so a named slice gets a number after the ones being written.
      const { source } = await readJson<{ source: unknown }>(req);
      const round = this.latest();
      let named;
      try {
        named = nameSlices(this.dir, round, typeof source === "string" ? source : "", (this.explainer?.pending(round) ?? []).map((job) => job.id));
      } catch (err) {
        throw new HttpError(409, (err as Error).message);
      }
      this.agent.work();
      this.writeProposed();
      this.slicesChanged();
      return json(res, { round, slices: named.slices, unwritten: this.unwritten() });
    }
    const aspectMatch = pathname.match(/^\/aspects\/([^/]+)$/);
    if (req.method === "POST" && aspectMatch) {
      const { source } = await readJson<{ source: unknown }>(req);
      this.agent.work();
      try {
        let file = "";
        const [round, name] = [this.latest(), decodeURIComponent(aspectMatch[1])];
        this.jobs.handIn({ kind: "aspect", round, subject: name, accept: (text) => (file = saveAspect(this.dir, round, name, text)) }, typeof source === "string" ? source : "");
        this.contentChanged();
        return json(res, { file });
      } catch (err) {
        throw err instanceof HttpError ? err : new HttpError(409, (err as Error).message);
      }
    }
    if (route === "GET /file") {
      // A file of the project, for the pane beside a slice's page; `ProjectFiles` says which may be shown.
      const file = url.searchParams.get("path") ?? "";
      const lines = await this.projectFiles.lines(this.roundParam(url), file);
      if (!lines) return json(res, { error: "no such file in the project" }, 404);
      return json(res, { path: file, lines } satisfies ProjectFile);
    }
    if (route === "GET /source") {
      const source = await this.target.source(this.roundParam(url), full, url.searchParams.get("path") ?? "");
      if (source === "not in the diff") return json(res, { error: source }, 404);
      if (!source) return json(res, { error: "the file no longer matches the diff" }, 409);
      return json(res, source);
    }
    if (route === "GET /blob" || route === "HEAD /blob") {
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
    if (route === "GET /threads") {
      const round = this.roundParam(url);
      const own = this.commentsOf(round).state();
      const readOnly = round !== this.latest();
      // `finished` is about the review, not the round asked for: it is finished from any round, and a past round's own flag is history.
      const failed = this.jobs.list("answer", round).flatMap((j) => (j.status === "failed" ? [[j.subject, j.error]] : []));
      const explaining = this.jobs.list("question", round).map((j) => [j.subject, j.status === "failed" ? { error: j.error } : {}]);
      return json(res, { ...own, ...(explaining.length > 0 ? { explaining: Object.fromEntries(explaining) } : {}), ...(failed.length > 0 ? { failed: Object.fromEntries(failed) } : {}), round, agentConnected: this.live().agentConnected() || this.wakes(), agent: this.agentState(), finishTaken: !!this.saved.get().finished?.taken, finished: this.live().state().finished, readOnly } satisfies ThreadsState);
    }
    if (route === "POST /threads") {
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
      if (threadMatch[2] === "retry") {
        if (!this.jobs.retry({ kind: "answer", round: this.latest(), subject: String(id) })) throw new HttpError(404, "nothing to answer again in this thread");
        return json(res, { ok: true });
      }
      const body = await readJson<{ text: string }>(req);
      const text = requireText(body.text);
      if (threadMatch[2] === "messages") return json(res, this.live().comment(text, { threadId: id }));
      this.agent.work();
      const comments = this.live();
      this.jobs.handIn({ kind: "answer", round: this.latest(), subject: String(id), accept: (reply) => comments.answer(id, reply) }, text);
      return json(res, comments.state().threads.find((t) => t.id === id));
    }
    if (route === "GET /viewed") return json(res, readViewed(path.join(this.dir, this.roundParam(url))));
    if (route === "POST /viewed") {
      const body = await readJson<{ keys: unknown; viewed: unknown }>(req);
      const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === "string" && !!k) : [];
      if (keys.length === 0) throw new HttpError(400, "keys are required");
      const viewed = setViewed(path.join(this.dir, this.roundParam(url)), keys, body.viewed === true);
      this.updates.broadcast("viewed", {});
      return json(res, viewed);
    }
    if (route === "POST /viewed/lines") {
      const body = await readJson<{ file: unknown; lines: unknown; viewed: unknown }>(req);
      const lines = Array.isArray(body.lines) ? body.lines.filter((l): l is string => typeof l === "string" && /^(old|new):\d+$/.test(l)) : [];
      if (typeof body.file !== "string" || !body.file || lines.length === 0) throw new HttpError(400, "file and lines are required");
      const viewed = setViewedLines(path.join(this.dir, this.roundParam(url)), body.file, lines, body.viewed === true);
      this.updates.broadcast("viewed", {});
      return json(res, viewed);
    }
    if (route === "POST /finish") {
      const body = await readJson<{ note?: unknown }>(req);
      const round = this.latest();
      // Before the agent hears of it, which may be at once. What it has taken it is not asked to take again.
      const { finished } = this.saved.get();
      this.saved.set({ finished: { round, at: new Date().toISOString(), taken: !!finished?.taken } });
      this.live().finish(typeof body.note === "string" ? body.note : undefined);
      this.jobs.stop(STOPPED);
      this.answerer?.stop();
      this.updates.broadcast("slices", {});
      return json(res, { ok: true });
    }
    if (route === "POST /open") {
      this.open(await readJson<OpenedBy>(req));
      return json(res, { ok: true });
    }
    if (route === "POST /wake") {
      // `mex wait` of a session that can be woken: it need not stay, unless there is something for it already.
      const request = await readJson<WakeRequest>(req);
      const can = await canWake(request);
      if (can && !this.live().pending()) {
        // Tells what a `mex wait` tells: the aspects are written, a grill has no more questions.
        const event = await this.live().wait(0);
        this.live().undeliver(event);
        this.answerer?.warm(this.latest());
        this.saved.set({ wake: { thread: request.thread, at: Date.now() } });
        // Came in the meantime.
        if (this.live().pending()) void this.wakeAgent();
        return json(res, { later: true });
      }
      return json(res, { later: false });
    }
    if (route === "GET /wait") {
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
    if (req.method === "GET" && pathname.startsWith(MEDIA)) {
      // /media/<round>/<name>: the media of that round
      const [round, ...name] = decodeURIComponent(pathname.slice(MEDIA.length)).split("/");
      if (!listRounds(this.dir).includes(round)) return json(res, { error: `no round ${round}` }, 404);
      return serveMedia(path.join(this.dir, round, MEDIA_DIR), name.join("/"), req, res);
    }
    return false;
  }
}
