import http from "node:http";
import { tmpdir } from "node:os";
import { watch, existsSync, createReadStream, statSync } from "node:fs";
import { readFile, writeFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listRounds, loadRound, projectDirOf, roundSource, targetKind, type LoadedRound } from "../core/review.ts";
import { PROPOSAL_FILE, nameSlices, readProposal } from "../core/proposal.ts";
import { SLICES_DIR, replyParts, sliceNumber } from "../core/slice.ts";
import { SliceRenderer, type ParsedPage } from "../core/slicePages.ts";
import { ProjectFiles } from "../core/projectFiles.ts";
import { BREADCRUMBS_DIR } from "../core/breadcrumbs.ts";
import { loadDecisions } from "../core/decisions.ts";
import { highlightFile } from "../core/highlight.ts";
import { imageType } from "../core/image.ts";
import { blobSize, readBlob } from "../core/source.ts";
import { MEDIA_DIR, MEDIA_URL } from "../core/aspect.ts";
import { THREADS_FILE } from "../core/threads.ts";
import { VIEWED_FILE, readViewed, setViewedLines, setViewed } from "../core/viewed.ts";
import { parseAnchor } from "../core/anchor.ts";
import type { Anchor, Draft, InRound, ProjectFile, SlicePage, SlicesState, Review, Source, Thread, ThreadsState } from "../core/types.ts";
import { Comments, HttpError } from "./comments.ts";
import { Answerer } from "./answerer.ts";
import { Explainer } from "./explainer.ts";
import { OMP, OPENCODE, openAcp } from "./acpSession.ts";
import { GRILL_BRIEF } from "./grill/brief.ts";
import { GrillComments } from "./grill/comments.ts";
import { grillRoute } from "./grill/routes.ts";
import { AgentWatch } from "./agentWatch.ts";
import { openClaude } from "./claudeSession.ts";
import { openCodex } from "./codexSession.ts";
import { openPi } from "./piSession.ts";
import type { OpenSession } from "./session.ts";

/** The agents whose headless session can answer comments, by the name `mex serve --agent` takes. */
export const AGENTS: Record<string, OpenSession> = {
  claude: openClaude,
  codex: openCodex,
  pi: openPi,
  // Over the Agent Client Protocol.
  opencode: openAcp(OPENCODE),
  omp: openAcp(OMP),
};

export interface ServerOptions {
  /** Target directory: the rounds of one review (`.mex/reviews/<target>`). */
  reviewDir: string;
  /** 0 = random free port. */
  port: number;
  /** Interface to listen on; `0.0.0.0` makes the server reachable from outside a container. */
  host: string;
  /** Directory with the prebuilt UI (index.html + assets). */
  uiDir: string;
  /** Exit when nobody has the page open for this long. 0 disables. */
  idleTimeoutMs: number;
  /**
   * The agent running the review (a key of `AGENTS`): comments are answered by
   * a headless session of it, streamed into the thread (see answerer.ts), and
   * the slices (the ones the agent names and the ones asked for with "+") are
   * each written by another one (see explainer.ts). Absent: comments are
   * answered by the agent's own `mex wait` loop, and there are no slices.
   */
  agent?: string;
  /** The process of the agent running the review, when `mex serve` found it: its exit is shown in the UI. */
  agentPid?: number;
  /** See `FINISH_GRACE_MS`; shorter in tests. */
  finishGraceMs?: number;
}

/** Written next to the rounds so the other `mex` commands can find the server. */
export interface ServerInfo {
  port: number;
  pid: number;
  url: string;
}

export const SERVER_INFO_FILE = "server.json";

/**
 * After "Finish review" the agent takes the `finished` event and runs `mex stop`.
 * When no `mex wait` has taken the event for this long, nobody will, and the
 * server closes itself. Long enough for an agent that is in the middle of
 * answering a comment or of writing an aspect to come back to `mex wait`.
 */
const FINISH_GRACE_MS = 5 * 60_000;

export function defaultUiDir(): string {
  // dist/cli.js -> dist/ui ; src/server/index.ts -> dist/ui
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, here.endsWith("dist") ? "ui" : "../../dist/ui");
}

/** A slice being written reaches the UI at most this often. */
const SLICE_DRAFT_INTERVAL_MS = 400;

/**
 * Serves every round of a target. The latest round is live: comments go to
 * it and the agent's `mex wait` reads from it. Earlier rounds are read-only.
 */
export async function startServer(opts: ServerOptions): Promise<ServerInfo> {
  const state = new TargetState(opts.reviewDir);
  const sse = new SseHub();
  const comments = new Map<string, Comments>();
  const latest = () => {
    const id = listRounds(opts.reviewDir).at(-1);
    if (!id) throw new HttpError(404, "no rounds yet");
    return id;
  };
  const projectDir = projectDirOf(opts.reviewDir);
  // A target is a review or a grill (`/mex:grill`, see server/grill/) for good.
  const grill = targetKind(opts.reviewDir) === "grill";
  const answerer =
    opts.agent && AGENTS[opts.agent] && projectDir
      ? new Answerer({
          open: AGENTS[opts.agent],
          reviewDir: opts.reviewDir,
          projectDir,
          model: process.env.MEX_ANSWER_MODEL || undefined,
          log: path.join(tmpdir(), `mex-answerer-${process.pid}.log`),
          brief: grill ? GRILL_BRIEF : undefined,
        })
      : null;
  // The slices: the written ones are files of the round, the rest the explainer's.
  let slicesTimer: NodeJS.Timeout | null = null;
  const explainer =
    opts.agent && AGENTS[opts.agent]
      ? new Explainer({
          open: AGENTS[opts.agent],
          reviewDir: opts.reviewDir,
          // A fixture has no project, only the changed files of each round.
          cwd: (round) => roundSource(opts.reviewDir, round)?.dir ?? opts.reviewDir,
          model: process.env.MEX_EXPLAIN_MODEL || undefined,
          log: path.join(tmpdir(), `mex-explainer-${process.pid}.log`),
          onSaved: () => savedSlices.clear(),
          onChange: () => {
            slicesTimer ??= setTimeout(() => {
              slicesTimer = null;
              sse.broadcast("slices", {});
            }, SLICE_DRAFT_INTERVAL_MS);
          },
        })
      : null;
  /** The files of the project that the pages show: highlighted once, and again when they change. */
  const projectFiles = new ProjectFiles(opts.reviewDir);
  /**
   * The written pages by round as their files have them; anew after any change of the review's files.
   * What they show of the project (the lines of `@code`) is added on every request, so it is never stale.
   */
  const savedSlices = new Map<string, { stamp: number; pages: Promise<ParsedPage[]> }>();
  /** Why no slice of the round being reviewed is written, when none is. */
  const unwritten = (): string | undefined => {
    if (!explainer) return `a slice needs an agent to write it: run \`mex serve --agent <${Object.keys(AGENTS).join("|")}>\``;
    if (live().state().finished) return "the review is finished";
    // A project to look into, or a fixture's snapshot of one.
    if (!roundSource(opts.reviewDir, latest())) return "there is no project to write a slice from";
  };
  // Only of the round being reviewed.
  const canAsk = (round: string) => round === latest() && !unwritten();
  const slices = async (round: string): Promise<SlicesState> => {
    const renderer = new SliceRenderer(opts.reviewDir, round, (await state.get(round, false)).diff, projectFiles);
    // The jobs first: one that is saved and dropped while the files are read is then in neither list
    // only if it is taken out of this one, which happens when the files have it.
    const jobs = explainer?.pending(round) ?? [];
    const proposed = readProposal(path.join(opts.reviewDir, round)).slices.map((p) => p.id);
    // A page may show a conversation (`@thread`): the round's threads are part of what it was parsed from.
    const stamp = statSync(path.join(opts.reviewDir, round, THREADS_FILE), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    let parsed = savedSlices.get(round);
    if (parsed?.stamp !== stamp) {
      const pages = renderer.parsed();
      savedSlices.set(round, (parsed = { stamp, pages }));
      pages.catch(() => savedSlices.delete(round));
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
    return { round, canAsk: canAsk(round), pages };
  };
  /** The slices the agent named for the live round are written from the moment they are named. */
  const writeProposed = () => {
    const round = listRounds(opts.reviewDir).at(-1);
    if (explainer && round && canAsk(round)) explainer.propose(round);
  };
  const commentsOf = (round: string) => {
    let c = comments.get(round);
    if (!c) {
      comments.set(round, (c = grill ? new GrillComments(path.join(opts.reviewDir, round)) : new Comments(path.join(opts.reviewDir, round))));
      c.onChange(() => sse.broadcast("threads", {}));
      c.onDraft((draft) => sse.broadcast("draft", { ...draft, round } satisfies InRound<Draft>));
      if (round === latest()) answerer?.attach(c, round);
    }
    return c;
  };
  const live = () => commentsOf(latest());
  const roundParam = (url: URL) => {
    const round = url.searchParams.get("round") || latest();
    if (!listRounds(opts.reviewDir).includes(round)) throw new HttpError(404, `no round ${round}`);
    return round;
  };
  // Any change of the review's files is the agent's doing: comments and viewed marks are not watched.
  const agent = new AgentWatch({ pid: opts.agentPid });
  const agentState = () => {
    const c = listRounds(opts.reviewDir).length > 0 ? live() : null;
    return agent.state({ waiting: c?.agentWaiting() ?? false, lastWait: c?.waitedAt() ?? 0 });
  };
  state.onChange(() => {
    agent.work();
    savedSlices.clear();
    sse.broadcast("reload", {});
  });
  state.onSlices(() => {
    savedSlices.clear();
    writeProposed();
    sse.broadcast("slices", {});
  });
  writeProposed();
  // Nothing tells the server that the agent has exited or gone silent, so it looks.
  let shownAgentState = agentState();
  /** "Finish review" was pressed: when, and whether a `mex wait` has taken the event. */
  let finish: { at: number; taken: boolean } | null = null;
  setInterval(() => {
    const now = agentState();
    // The agent that would run `mex stop` has exited, or never came for the event. Looked at
    // on every tick and not once at the finish: the agent may exit, or prove to be alive, after it.
    if (finish && (agent.exited() || (!finish.taken && Date.now() - finish.at > (opts.finishGraceMs ?? FINISH_GRACE_MS)))) return void shutdown();
    if (now === shownAgentState) return;
    shownAgentState = now;
    sse.broadcast("threads", {});
  }, 2_000).unref();
  watchDecisions(opts.reviewDir, () => sse.broadcast("decisions", {}));
  // The reviewer may comment on the code while the aspects are still being
  // written, so the answerer gets ready at once and not at the first comment.
  const firstRound = listRounds(opts.reviewDir).at(-1);
  if (firstRound) answerer?.warm(firstRound);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = `${req.method} ${url.pathname}`;
      const threadMatch = url.pathname.match(/^\/api\/threads\/(\d+)\/(messages|answer)$/);
      const retryMatch = url.pathname.match(/^\/api\/slices\/([^/]+)\/retry$/);
      const full = url.searchParams.get("full") === "1";
      if (req.method !== "GET" && req.method !== "HEAD" && fromAnotherSite(req)) throw new HttpError(403, "not from this page");

      if (url.pathname.startsWith("/api/grill")) {
        const grilled = live();
        if (!(grilled instanceof GrillComments)) throw new HttpError(400, "not a grill: one is started with `mex grill`");
        const result = await grillRoute(route, () => readJson(req), { comments: grilled, roundDir: path.join(opts.reviewDir, latest()), agentWorks: () => agent.work() });
        if (result !== undefined) return json(res, result);
      }
      if (route === "GET /api/review") return json(res, await state.get(roundParam(url), full));
      if (route === "GET /api/updates") return sse.subscribe(req, res);
      if (route === "GET /api/decisions") return json(res, await loadDecisions(opts.reviewDir, roundParam(url)));
      if (route === "GET /api/slices") return json(res, await slices(roundParam(url)));
      if (route === "POST /api/slices" || (req.method === "POST" && retryMatch)) {
        // The body first: the checks below then hold at the moment the slice is started, with nothing awaited between.
        const question = retryMatch ? "" : requireText((await readJson<{ question: string }>(req)).question);
        const reason = unwritten();
        if (!explainer || reason) throw new HttpError(409, reason ?? "");
        const job = retryMatch ? explainer.retry(latest(), decodeURIComponent(retryMatch[1])) : explainer.ask(latest(), question);
        if (!job) throw new HttpError(404, "no such slice");
        sse.broadcast("slices", {});
        return json(res, { id: job.id });
      }
      if (route === "POST /api/slices/named") {
        // `mex slices`: named here, not by the CLI, so a named slice gets a number after the ones being written.
        const { source } = await readJson<{ source: unknown }>(req);
        const round = latest();
        let named;
        try {
          named = nameSlices(opts.reviewDir, round, typeof source === "string" ? source : "", (explainer?.pending(round) ?? []).map((job) => job.id));
        } catch (err) {
          throw new HttpError(409, (err as Error).message);
        }
        writeProposed();
        sse.broadcast("slices", {});
        return json(res, { round, slices: named.slices, unwritten: unwritten() });
      }
      if (route === "GET /api/file") {
        // A file of the project, for the pane beside a slice's page; `ProjectFiles` says which may be shown.
        const file = url.searchParams.get("path") ?? "";
        const lines = await projectFiles.lines(roundParam(url), file);
        if (!lines) return json(res, { error: "no such file in the project" }, 404);
        return json(res, { path: file, lines } satisfies ProjectFile);
      }
      if (route === "GET /api/source") {
        const source = await state.source(roundParam(url), full, url.searchParams.get("path") ?? "");
        if (source === "not in the diff") return json(res, { error: source }, 404);
        if (!source) return json(res, { error: "the file no longer matches the diff" }, 409);
        return json(res, source);
      }
      if (route === "GET /api/blob" || route === "HEAD /api/blob") {
        // An image of the diff, before (`side=old`) or after the change. Only what the diff itself names is served.
        // HEAD tells the page the file's size, which an <img> cannot.
        const round = roundParam(url);
        const review = await state.get(round, full);
        const file = ((full && review.fullDiff) || review.diff).find((f) => f.path === url.searchParams.get("path"));
        const old = url.searchParams.get("side") === "old";
        const id = old ? file?.oldBlob : file?.newBlob;
        const type = file && imageType(old ? file.oldPath : file.path);
        const roundDir = path.join(opts.reviewDir, round);
        // HEAD asks git for the size alone, not for the content.
        const blob = id && type && req.method === "GET" ? await readBlob(roundDir, projectDir, id) : null;
        const size = blob ? blob.length : id && type && req.method === "HEAD" ? await blobSize(roundDir, projectDir, id) : null;
        if (size === null) return json(res, { error: "no such image" }, 404);
        // A URL that names the content (`v=<id>`) always answers with the same bytes.
        const cache = url.searchParams.get("v") === id ? "private, max-age=31536000, immutable" : "no-cache";
        // An SVG opened by its URL is a document: the sandbox keeps a script in it from running on this origin.
        res.writeHead(200, { "Content-Type": type!, "Content-Length": size, "Cache-Control": cache, "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
        return res.end(blob ?? undefined);
      }
      if (route === "GET /api/threads") {
        const round = roundParam(url);
        const own = commentsOf(round).state();
        const readOnly = round !== latest();
        // `finished` is about the review, not the round asked for: it is finished from any round, and a past round's own flag is history.
        return json(res, { ...own, round, agentConnected: live().agentConnected(), agent: agentState(), finishTaken: !!finish?.taken, finished: live().state().finished, readOnly } satisfies ThreadsState);
      }
      if (route === "POST /api/threads") {
        const body = await readJson<{ anchor: unknown; text: string }>(req);
        let anchor: Anchor;
        try {
          anchor = parseAnchor(body.anchor);
        } catch (err) {
          throw new HttpError(400, (err as Error).message);
        }
        const round = latest();
        return json(res, { ...commentsOf(round).comment(requireText(body.text), { anchor }), round } satisfies InRound<Thread>);
      }
      if (req.method === "POST" && threadMatch) {
        const id = Number(threadMatch[1]);
        const body = await readJson<{ text: string }>(req);
        if (threadMatch[2] === "answer") agent.work();
        const thread =
          threadMatch[2] === "messages"
            ? live().comment(requireText(body.text), { threadId: id })
            : live().answer(id, requireText(body.text));
        return json(res, thread);
      }
      if (route === "GET /api/viewed") return json(res, readViewed(path.join(opts.reviewDir, roundParam(url))));
      if (route === "POST /api/viewed") {
        const body = await readJson<{ keys: unknown; viewed: unknown }>(req);
        const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === "string" && !!k) : [];
        if (keys.length === 0) throw new HttpError(400, "keys are required");
        const viewed = setViewed(path.join(opts.reviewDir, roundParam(url)), keys, body.viewed === true);
        sse.broadcast("viewed", {});
        return json(res, viewed);
      }
      if (route === "POST /api/viewed/lines") {
        const body = await readJson<{ file: unknown; lines: unknown; viewed: unknown }>(req);
        const lines = Array.isArray(body.lines) ? body.lines.filter((l): l is string => typeof l === "string" && /^(old|new):\d+$/.test(l)) : [];
        if (typeof body.file !== "string" || !body.file || lines.length === 0) throw new HttpError(400, "file and lines are required");
        const viewed = setViewedLines(path.join(opts.reviewDir, roundParam(url)), body.file, lines, body.viewed === true);
        sse.broadcast("viewed", {});
        return json(res, viewed);
      }
      if (route === "POST /api/finish") {
        const body = await readJson<{ note?: unknown }>(req);
        live().finish(typeof body.note === "string" ? body.note : undefined);
        answerer?.stop();
        explainer?.stop();
        sse.broadcast("slices", {});
        // The agent that takes the `finished` event runs `mex stop`; the interval above closes the server when there is none.
        finish ??= { at: Date.now(), taken: false };
        return json(res, { ok: true });
      }
      if (route === "POST /api/agent") {
        // `mex serve` found this server running: the agent that ran it is the one to watch now.
        const body = await readJson<{ pid?: unknown }>(req);
        agent.register(typeof body.pid === "number" ? body.pid : undefined);
        sse.broadcast("threads", {});
        return json(res, { ok: true });
      }
      if (route === "GET /api/wait") {
        const timeout = Number(url.searchParams.get("timeout") ?? 50_000);
        const comments = live();
        // The agent has written the aspects and listens: the answerer gets a session that knows them.
        answerer?.warm(latest());
        const gone = new AbortController();
        res.on("close", () => gone.abort());
        const event = await comments.wait(timeout, gone.signal);
        // The agent's `mex wait` went away (interrupted or killed) while waiting.
        if (gone.signal.aborted) return comments.undeliver(event);
        if (event.type === "finished" && finish && !finish.taken) {
          finish.taken = true;
          sse.broadcast("threads", {});
        }
        return json(res, event);
      }
      if (req.method === "GET" && url.pathname.startsWith(MEDIA_URL)) {
        // /api/media/<round>/<name>: the media of that round
        const [round, ...name] = decodeURIComponent(url.pathname.slice(MEDIA_URL.length)).split("/");
        if (!listRounds(opts.reviewDir).includes(round)) return json(res, { error: `no round ${round}` }, 404);
        return serveMedia(path.join(opts.reviewDir, round, MEDIA_DIR), name.join("/"), req, res);
      }
      if (url.pathname.startsWith("/api/")) return json(res, { error: "not found" }, 404);
      return serveStatic(opts.uiDir, url.pathname, res);
    } catch (err) {
      if (err instanceof HttpError) return json(res, { error: err.message }, err.status);
      console.error(err);
      json(res, { error: String(err) }, 500);
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port, opts.host, resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port;
  const info: ServerInfo = { port, pid: process.pid, url: `http://localhost:${port}/` };
  await writeFile(path.join(opts.reviewDir, SERVER_INFO_FILE), JSON.stringify(info, null, 2) + "\n");

  const shutdown = async () => {
    answerer?.stop();
    explainer?.stop();
    await rm(path.join(opts.reviewDir, SERVER_INFO_FILE), { force: true });
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  if (opts.idleTimeoutMs > 0) {
    let idleSince = Date.now();
    setInterval(() => {
      if (sse.size > 0) idleSince = Date.now();
      else if (Date.now() - idleSince > opts.idleTimeoutMs) {
        console.error("mex: no open pages for a while, shutting down");
        void shutdown();
      }
    }, 30_000).unref();
  }
  return info;
}

/** A loaded round and the highlighted new versions of its files shown so far, by diff and path. */
interface CachedRound extends LoadedRound {
  highlighted: Map<string, Promise<Source>>;
}

/**
 * Caches parsed rounds, with the new versions of their files, and
 * invalidates them when anything in the target directory changes (a new
 * round included). Thread and viewed files are not content: their changes
 * reach the UI as `threads` and `viewed` events; the slices have listeners
 * of their own.
 */
class TargetState {
  private cached = new Map<string, Promise<CachedRound>>();
  private listeners: Array<() => void> = [];
  private sliceListeners: Array<() => void> = [];
  private debounce: NodeJS.Timeout | null = null;
  private slicesDebounce: NodeJS.Timeout | null = null;
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    // Recursive watch is supported on macOS and on Linux since Node 20.
    watch(dir, { recursive: true }, (_event, file) => {
      const name = file ? path.basename(file.toString()) : "";
      if (name === SERVER_INFO_FILE || name === THREADS_FILE || name === VIEWED_FILE) return;
      // The slices are not part of the `Review`: naming them or writing one loads nothing again.
      if (file?.toString().split(path.sep)[1] === SLICES_DIR || name === PROPOSAL_FILE) {
        if (this.slicesDebounce) clearTimeout(this.slicesDebounce);
        this.slicesDebounce = setTimeout(() => this.sliceListeners.forEach((l) => l()), 150);
        return;
      }
      this.cached.clear();
      if (this.debounce) clearTimeout(this.debounce);
      this.debounce = setTimeout(() => this.listeners.forEach((l) => l()), 150);
    });
  }

  async get(round: string, full: boolean): Promise<Review> {
    return (await this.load(round, full)).review;
  }

  /**
   * The highlighted new version of `file` of the round's diff (`full`: of its
   * whole change), as read while loading the round; null when it was not
   * found (the file has no `lineCount`). Highlighting a whole file is slow,
   * so it is done once per loaded round.
   */
  async source(round: string, full: boolean, file: string): Promise<Source | null | "not in the diff"> {
    const loaded = await this.load(round, full);
    const diff = full ? loaded.review.fullDiff : loaded.review.diff;
    if (!diff?.some((f) => f.path === file)) return "not in the diff";
    const lines = (full ? loaded.newVersions.fullDiff : loaded.newVersions.diff).get(file);
    if (!lines) return null;
    const key = `${full}:${file}`;
    let source = loaded.highlighted.get(key);
    if (!source) {
      source = highlightFile(file, lines).then((html) => ({ lines: lines.map((text, i) => ({ text, html: html[i] })) }));
      loaded.highlighted.set(key, source);
      source.catch(() => loaded.highlighted.delete(key));
    }
    return source;
  }

  private load(round: string, full: boolean): Promise<CachedRound> {
    const key = `${round}:${full}`;
    let loaded = this.cached.get(key);
    if (!loaded) {
      loaded = loadRound(this.dir, round, { full }).then((r) => ({ ...r, highlighted: new Map() }));
      this.cached.set(key, loaded);
    }
    return loaded;
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  /** The slices were named, or one was written, edited or removed. */
  onSlices(listener: () => void) {
    this.sliceListeners.push(listener);
  }
}

/**
 * The agent appends to the decision log while the review is open, and its
 * first decision creates the log directory. So the watch is on `.mex/`, which
 * holds the reviews and always exists here, and reacts only to changes under
 * `breadcrumbs/`. The fixtures' snapshot never changes.
 */
function watchDecisions(reviewDir: string, listener: () => void) {
  const projectDir = projectDirOf(reviewDir);
  if (!projectDir) return;
  const mexDir = path.join(projectDir, path.dirname(BREADCRUMBS_DIR));
  const prefix = path.basename(BREADCRUMBS_DIR);
  let debounce: NodeJS.Timeout | null = null;
  watch(mexDir, { recursive: true }, (_event, file) => {
    // No file name (some platforms): it may be the log, so refetch anyway.
    if (file && file.toString().split(path.sep)[0] !== prefix) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(listener, 150);
  });
}

class SseHub {
  private clients = new Set<http.ServerResponse>();

  get size() {
    return this.clients.size;
  }

  subscribe(req: http.IncomingMessage, res: http.ServerResponse) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write("event: hello\ndata: {}\n\n");
    this.clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  broadcast(event: string, data: unknown) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(payload);
  }
}

function json(res: http.ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

/**
 * Whether a page of another site made the browser send this: any website may send requests to localhost. The
 * browser says where a request comes from; the CLI, which is not one, says nothing. (`Origin` and `Host` are
 * not compared: behind a forwarded port they differ for our own page too.)
 */
function fromAnotherSite(req: http.IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"];
  return site !== undefined && site !== "same-origin" && site !== "none";
}

function requireText(text: unknown): string {
  if (typeof text !== "string" || !text.trim()) throw new HttpError(400, "text is required");
  return text.trim();
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

async function serveStatic(uiDir: string, pathname: string, res: http.ServerResponse) {
  let file = path.join(uiDir, path.normalize(pathname));
  if (!file.startsWith(uiDir) || !existsSync(file) || !path.extname(file)) {
    file = path.join(uiDir, "index.html"); // SPA fallback
  }
  if (!existsSync(file)) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(`UI not built: ${uiDir} is missing. Run \`pnpm run build\` in the mex checkout.`);
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" });
  res.end(await readFile(file));
}

/** A file the agent saved into the review's media directory. Supports `Range` so videos can seek. */
async function serveMedia(mediaDir: string, name: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const file = path.join(mediaDir, path.normalize(name));
  const info = file.startsWith(mediaDir + path.sep) ? await stat(file).catch(() => null) : null;
  if (!info?.isFile()) return json(res, { error: "no such media file" }, 404);
  const headers = {
    "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    // An SVG opened by its URL is a document: no script in it runs on this origin.
    "Content-Security-Policy": "sandbox",
    "X-Content-Type-Options": "nosniff",
  };
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (start > end || start >= info.size) {
      res.writeHead(416, { "Content-Range": `bytes */${info.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${info.size}`, "Content-Length": end - start + 1 });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": info.size });
  createReadStream(file).pipe(res);
}
