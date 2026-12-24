#!/usr/bin/env node
// `mex` CLI: the agent-agnostic side of the skill. See MVP.md, "Agent <-> UI loop".

import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REVIEWS_DIR } from "../engine/git/git.ts";
import { currentTarget, listRounds, roundInfo, targetKind } from "../hosts/local/store/rounds.ts";
import { type StartResult } from "../hosts/local/store/startReview.ts";
import type { AgentEvent } from "../core/types.ts";
import type { ProposedSlice } from "../core/proposal.ts";
import { reviewTarget } from "../core/round.ts";
import { SavedState } from "../hosts/local/store/reviewState.ts";
import { formatThreads } from "../core/threads.ts";
import { readThreadsFile } from "../hosts/local/store/threads.ts";
import { formatGrill } from "../core/grill/questions.ts";
import { GRILL_USAGE, grillCommand } from "./grill.ts";
import { apiUrl, pagesUrl } from "../core/urls.ts";
import { AUTO, MAIN, WORKTREE } from "../engine/git/git.ts";
import { startServer, defaultUiDir, AGENTS, type OpenedBy, type Started, type StartReviewRequest } from "../server/index.ts";
import { Unreachable, alive, ask, ensureServer, findServer, hostFor, portFor, stopServer, withLock, type ServerWish } from "./server.ts";
import type { WakeRequest } from "../server/wake.ts";
import { readServerInfo, type ServerInfo } from "../server/serverInfo.ts";
import { SHARED_SKILL_COMMANDS } from "../skills/commands.ts";
import { DETECTED_AGENTS, detectAgent, findAgentPid, codexSession, nearestAgent } from "../server/agentWatch.ts";

const USAGE = `Usage:
  mex start "<subject>" --target <name> --base <rev|${AUTO}|${MAIN}> --head <rev|${WORKTREE}> [--full] [--fresh] [--diff-only] [--branch <name>]
                                            start a round of the review of <name>: the whole change, or the changes
                                            since the previous round when there is one (--full: the whole change anyway);
                                            --diff-only: a round without aspects, only the diff to read and ask about
                                            (and its slices, when it has parts);
                                            --base ${MAIN}: main, or master where there is no main;
                                            --base ${AUTO}: the same, but for a branch stacked on another one the
                                            base of its open pull request, when \`gh\` can tell it
  mex start ... --serve [--agent <${Object.keys(AGENTS).join("|")}|auto>] [--no-open]
                                            then open the review as \`mex serve\` does, in the same command
  git diff ... | mex start "<subject>"      start a round from a diff on stdin (always reviews the whole change)
  mex start --reuse [--clear]               keep the latest round's diff, refresh aspects.md; --clear also removes aspects/
  mex aspect <NN> < text                    save aspect NN of the latest round (its markdown on stdin); refused, with
                                            the reasons, when the text does not follow the aspect file format
  mex slices < text                         name the slices of the latest round, for a change with parts that can be
                                            reviewed one by one (on stdin: a "# <title>" line for each, and under it
                                            what the slice is to explain); the server writes them
  mex serve [--review <name>] [--host H] [--port N] [--no-open] [--foreground] [--idle-timeout <minutes>] [--agent <${Object.keys(AGENTS).join("|")}|auto>]
                                            open a review in its server, which is started when it is not
                                            running, and stops when nobody uses the review
                                            --agent: comments are answered by a headless session of that agent and
                                            shown as they are written (model: $MEX_ANSWER_MODEL, default the agent's
                                            own), so \`mex wait\` does not get them. A slice
                                            (one named with \`mex slices\`, or asked for with "+" in the UI) is
                                            written by another such session (model: $MEX_EXPLAIN_MODEL, default
                                            the agent's own). auto: the agent this command runs in, when it is
                                            one of ${DETECTED_AGENTS.join(", ")}
  mex wait  [--timeout <seconds>]           wait until there is something for the agent to do (the review is finished) and
                                            print it as JSON; with --timeout, {"type":"timeout"} when nothing came
  mex answer <thread-id> [text]             reply to a comment thread (text from the argument or stdin)
  mex threads [--round NN]                  print the comments of a round (default: the latest) as markdown
  mex stop  [--review <name>]               stop the server of a review; the review is saved
  mex customize                             copy the built-in prompts to .mex/ for editing

${GRILL_USAGE}
Options:
  --aspects <file>   prompt for full rounds (default: .mex/aspects.md in the project, else the built-in one)
  --followup <file>  prompt for incremental rounds (default: .mex/aspects-followup.md, else the built-in one)
  --branch <name>    the branch the change was made on, for the Decisions page (default: the checked-out
                     branch when the round reviews it: the working tree, stdin, or a head that is HEAD)
  --review <name>    the review a command is about, as \`mex start\` printed it, or its directory
                     (default: the one \`mex start\` last used, in ./${REVIEWS_DIR})
  --host <addr>      interface to listen on (default: $MEX_HOST, else 127.0.0.1; use 0.0.0.0 inside a container)
  --port <n>         port to listen on (default: $MEX_PORT, else the one the review's server
                     had the last time, else a random free one)

The browser is opened with $BROWSER when it is set (VS Code dev containers and Codespaces set it).
`;

const HERE = path.dirname(fileURLToPath(import.meta.url));
// dist/cli.js, or src/cli/index.ts when run from source
const PACKAGE_ROOT = path.resolve(HERE, HERE.endsWith("dist") ? ".." : "../..");
const PROMPTS = ["aspects.md", "aspects-followup.md"];
const builtinPrompt = (name: string) => path.join(PACKAGE_ROOT, "skills", "mex", name);

async function main(argv: string[]) {
  const [command, ...rest] = argv;
  switch (command) {
    case "start":
      return start(rest);
    case "aspect":
      return aspect(rest);
    case "slices":
      return slices(rest);
    case "serve":
      return serve(rest);
    case "wait":
      return wait(rest);
    case "answer":
      return answer(rest);
    case "server": // internal: the background process
      return server(rest);
    case "stop":
      return stop(rest);
    case "threads":
      return threads(rest);
    case "customize":
      return customize();

    default: {
      const grill = grillCommand(command, rest, { readStdin, fail, send, reviewServer, openedBy, show, agentOption });
      if (grill) return grill;
      process.stderr.write(USAGE);
      process.exit(command === undefined || command === "help" ? 0 : 1);
    }
  }
}

async function start(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowNegative: true, // --no-open
    options: {
      serve: { type: "boolean", default: false },
      agent: { type: "string" },
      open: { type: "boolean", default: true },
      reuse: { type: "boolean", default: false },
      clear: { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      fresh: { type: "boolean", default: false },
      "diff-only": { type: "boolean", default: false },
      target: { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      aspects: { type: "string" },
      followup: { type: "string" },
      branch: { type: "string" },
    },
    allowPositionals: true,
  });
  const subject = positionals.join(" ").trim();
  if (!subject && !values.reuse) fail("mex start: subject is required");
  if (values.reuse && values["diff-only"]) fail("mex start: --reuse is for writing aspects, it does not go with --diff-only");
  // Checked before the round is made: a round that is then not opened would be reported as unchanged on the next try.
  const agent = agentOption("start", values.agent);
  if (!values.serve && (values.agent || !values.open)) fail("mex start: --agent and --no-open go with --serve");
  const projectDir = process.cwd();
  const fromGit = Boolean(values.base || values.head);
  const patch = values.reuse || fromGit ? undefined : await readStdin();
  if (!values.reuse && !fromGit && !patch?.trim()) fail("mex start: empty diff on stdin");

  const request: StartReviewRequest = {
    subject,
    target: values.target,
    base: values.base,
    head: values.head,
    patch,
    aspectsFile: path.resolve(values.aspects ?? defaultPrompt(projectDir, "aspects.md")),
    followupFile: path.resolve(values.followup ?? defaultPrompt(projectDir, "aspects-followup.md")),
    full: values.full,
    fresh: values.fresh,
    diffOnly: values["diff-only"],
    reuse: values.reuse,
    branch: values.branch,
    clear: values.clear,
    openedBy: values.serve ? openedBy(agent) : undefined,
  };
  // The latest round of the review started last.
  const reused = values.reuse && !values.target ? currentTarget(projectDir) : null;
  if (values.reuse && !values.target && !reused) fail(`mex start: nothing to reuse, there is no review in ${REVIEWS_DIR}`);
  request.target = reused ? path.basename(reused) : reviewTarget(request);
  const server = await reviewServer(request.target);
  const result = await ask<Started<StartResult>>(server, "/api/reviews", request).catch((err) => fail(`mex start: ${err.message}`));
  describeStart(result);
  if (!values.serve) return;
  describeCommands(agent);
  show(server, path.dirname(result.dir), values.open, "Review UI: ");
}

/** The server of the review (or the grill) of this name, started when it is not running. */
async function reviewServer(name: string): Promise<ServerInfo> {
  return ensureServer(path.join(process.cwd(), REVIEWS_DIR, name), { replace: true }).catch((err) => fail(`mex: ${err.message}`));
}

/** The value of `--agent`, with `auto` resolved to the agent that runs this command. */
function agentOption(command: string, value: string | undefined): string | undefined {
  if (value === "auto") {
    const agent = detectAgent();
    if (!agent) fail(`mex ${command}: --agent auto could not tell which agent runs this command (it knows ${DETECTED_AGENTS.join(", ")}); name it: --agent <${Object.keys(AGENTS).join("|")}>`);
    return agent;
  }
  if (value && !AGENTS[value]) fail(`mex ${command}: --agent is one of ${Object.keys(AGENTS).join(", ")}, auto`);
  return value;
}

/** What `mex start` made, for the agent: the kind of round and what there is to write. */
function describeStart(result: Started<StartResult>) {
  const { dir, round } = result;
  // What every later command takes as `--review`: another review may be started in this project meanwhile.
  console.log(`Review: ${result.review}`);
  console.log(`Review directory: ${dir}`);
  if (result.unchanged) {
    console.log(`Unchanged: nothing changed since round ${round.id}. Do not write aspects; opened again (\`--serve\` here, or \`mex serve\`), it comes back with its discussion.`);
    return;
  }
  if (result.auto && "pr" in result.auto) {
    console.log(`Compared with ${result.auto.base}, the base of the branch's pull request #${result.auto.pr}, not with the main branch.`);
  } else if (result.auto) {
    console.log(`Compared with the main branch, but this branch may be stacked on ${result.auto.maybeOn}: the diff then has the changes of both.`);
  }
  if (round.kind === "incremental") {
    console.log(`Round ${round.id}: incremental, reviews the changes since round ${round.since} (diff.patch); the whole change is in full.patch.`);
    console.log(`The previous round's discussion and summaries: ${path.join(dir, "previous.md")}`);
    if (round.rebased) {
      console.log("The base of the change moved since then (a rebase, a merge of the base branch, a new commit under it): diff.patch leaves out what came with the new base.");
      if (round.rebased.conflicts.length > 0) {
        console.log(`Carrying the change over to the new base conflicted in ${round.rebased.conflicts.join(", ")}: where such a file has conflict markers in the removed lines`);
        console.log(`of diff.patch, they are the conflict as git left it (between the round ${round.since} version and the new base), and the added lines are how it was resolved.`);
      }
    }
  } else {
    console.log(`Round ${round.id}: reviews the whole change.`);
    if (result.baseNotCarriedOver) {
      console.log("The base of the change moved since the previous round and git could not tell its changes from the work of this round,");
      console.log("so this is not a follow-up round. The usual cause is a git older than 2.40; otherwise the previous round's commits are gone.");
    }
  }
  if (round.diffOnly) {
    // A follow-up round has no named slices (see `nameSlices`), with aspects or without.
    const slices = round.kind === "incremental" ? "" : " name its slices with `mex slices` if the change has parts,";
    console.log(`Diff only: this round has no aspects. Write none;${slices} and once it is open (\`--serve\` here, or \`mex serve\`), wait for comments.`);
    return;
  }
  console.log(`Prompt file: ${result.aspectsFile}`);
  console.log("Aspects to write, each saved with `mex aspect NN`:");
  for (const a of result.aspects) console.log(`  ${a.file}  # ${a.question}`);
}

function defaultPrompt(projectDir: string, name: string): string {
  const local = path.join(projectDir, ".mex", name);
  return existsSync(local) ? local : builtinPrompt(name);
}

async function customize() {
  const copied: string[] = [];
  for (const name of PROMPTS) {
    const target = path.join(process.cwd(), ".mex", name);
    if (existsSync(target)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(builtinPrompt(name), target);
    copied.push(target);
  }
  if (copied.length === 0) fail(`mex customize: ${PROMPTS.map((n) => path.join(".mex", n)).join(" and ")} already exist`);
  for (const file of copied) console.log(`Prompt file: ${file}`);
}

/** Saves an aspect of the latest round from stdin (see `saveAspect`). */
async function aspect(args: string[]) {
  const { values, positionals } = parseArgs({ args, options: { review: { type: "string" } }, allowPositionals: true });
  const [name] = positionals;
  if (!name || positionals.length > 1) fail("mex aspect: the aspect number is required, its text goes to stdin");
  const { file } = await send<{ file: string }>(values.review, `/aspects/${encodeURIComponent(name)}`, { source: await readStdin() }).catch((err) => fail(`mex aspect: ${err.message}`));
  console.log(`mex: saved ${file}`);
}

/**
 * Names the slices of the latest round, from stdin (see `parseProposal`): the server has each of them
 * written from that moment, and the reviewer may be reading them, so it is done once per round.
 */
async function slices(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string" } } });
  const { round, slices: named, unwritten } = await send<{ round: string; slices: ProposedSlice[]; unwritten?: string }>(values.review, "/slices/named", { source: await readStdin() }).catch((err) =>
    fail(`mex slices: nothing was saved. ${err.message}`),
  );
  console.log(`mex: named ${named.length} slices of round ${round}:`);
  for (const s of named) console.log(`  ${s.title}`);
  console.log(unwritten ? `The server does not write them, so they are not shown: ${unwritten}.` : "The server writes them.");
}

async function threads(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string" }, round: { type: "string" } } });
  const dir = reviewDir(values.review);
  const round = values.round?.padStart(2, "0") ?? listRounds(dir).at(-1);
  if (!round || !existsSync(path.join(dir, round))) fail(`mex threads: no round ${values.round ?? ""} in ${dir}`);
  const file = readThreadsFile(path.join(dir, round));
  const format = targetKind(dir) === "grill" ? formatGrill : formatThreads;
  process.stdout.write(format(round, file.threads, file.note));
}

/** The review's directory: `--review` (its name, or the directory), else the one `mex start` last worked on. */
function reviewDir(review: string | undefined): string {
  if (!review) return currentTarget(process.cwd()) ?? fail(`mex: no review in ${REVIEWS_DIR} (run \`mex start\` first)`);
  const named = path.join(process.cwd(), REVIEWS_DIR, review);
  const dir = path.basename(review) === review && existsSync(named) ? named : path.resolve(review);
  if (!existsSync(dir)) fail(`mex: there is no review ${review}`);
  return dir;
}

async function serve(args: string[]) {
  const { values } = parseArgs({
    args,
    allowNegative: true, // --no-open
    options: {
      review: { type: "string" },
      host: { type: "string" },
      port: { type: "string" },
      open: { type: "boolean", default: true },
      foreground: { type: "boolean", default: false },
      "idle-timeout": { type: "string" },
      agent: { type: "string" },
    },
  });
  const dir = reviewDir(values.review);
  const agent = agentOption("serve", values.agent);
  describeCommands(agent);
  const wish: ServerWish = { host: values.host, port: Number(values.port) || undefined, idleTimeout: values["idle-timeout"] };

  if (values.foreground) {
    const running = await withLock(dir, async () => {
      if (await findServer(dir)) fail("mex serve: the server of this review is running already; stop it first (`mex stop`)");
      return run(dir, wish);
    });
    await running.open(openedBy(agent));
    show(running.info, dir, values.open, `mex: serving ${dir} at `);
    return;
  }
  const server = await ensureServer(dir, { ...wish, replace: true }).catch((err) => fail(`mex serve: ${err.message}`));
  if (wish.port && wish.port !== server.port) console.error(`mex: the server of this review is running on port ${server.port} already; \`mex stop\` it first to have it on ${wish.port}`);
  // The review may have been left by another session of the agent: this one runs it now.
  await ask(server, `${apiUrl(path.basename(dir))}/open`, openedBy(agent)).catch((err) => fail(`mex serve: ${err.message}`));
  show(server, dir, values.open);
}

/** `mex server <dir>`: the background process that `ensureServer` starts. */
async function server(args: string[]) {
  const { values, positionals } = parseArgs({ args, options: { host: { type: "string" }, port: { type: "string" }, "idle-timeout": { type: "string" } }, allowPositionals: true });
  await run(positionals[0], { host: values.host, port: Number(values.port) || undefined, idleTimeout: values["idle-timeout"] });
}

function run(reviewDir: string, wish: ServerWish) {
  return startServer({
    reviewDir,
    host: hostFor(reviewDir, wish),
    port: portFor(wish),
    uiDir: defaultUiDir(),
    idleTimeoutMs: Number(wish.idleTimeout ?? 30) * 60_000,
  }).catch((err) => fail(err.message));
}

/** How the user runs the skill in an agent that shares it with others, for the skill to tell them. */
function describeCommands(agent: string | undefined) {
  const commands = agent ? SHARED_SKILL_COMMANDS[agent] : undefined;
  if (!commands) return;
  console.log(`Review command: ${commands.review}`);
  console.log(`Customize command: ${commands.customize}`);
}

/** What the server is told of who opens a review; the models are those of the terminal this command runs in. */
function openedBy(agent: string | undefined): OpenedBy {
  return { agent, agentPid: agent ? findAgentPid(agent) : undefined, answerModel: process.env.MEX_ANSWER_MODEL || undefined, explainModel: process.env.MEX_EXPLAIN_MODEL || undefined };
}

/** Prints where the review is and opens it. The URL is printed last, after `label`: it is the line the agent reports to the user. */
function show(server: ServerInfo, dir: string, open: boolean, label = "") {
  const round = listRounds(dir).at(-1);
  // A diff-only round has nothing on the main page, so it opens on its diff.
  const url = new URL(`${pagesUrl(path.basename(dir))}/${round && roundInfo(dir, round).diffOnly ? "code" : ""}`, server.url).href;
  console.log(label + url);
  if (open) openBrowser(url);
}

/** Stops the server of a review. Those of the others go on. */
async function stop(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string" } } });
  const dir = reviewDir(values.review);
  const name = path.basename(dir);
  try {
    const running = await findServer(dir);
    if (!running) return console.log(`mex: no server running for ${name}`);
    await stopServer(running);
    console.log(`mex: stopped the server of ${name}. It is saved; \`mex serve --review ${name}\` opens it again.`);
  } catch (err) {
    fail(`mex stop: ${(err as Error).message}`);
  }
}

/** One request of `mex wait` to the server lasts this long: shorter than what makes the agent count as away. */
const WAIT_CHUNK_MS = 50_000;

/**
 * Waits for the next thing the agent has to do and prints it. That may take
 * hours, so the agent runs it in the background, or in one call for as long as
 * its shell allows, and an open review costs it no turns. A session of Codex
 * is not woken by a command that ends, but it is by a message: the server sends
 * one, and this returns at once, unless there is something already.
 */
async function wait(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string" }, timeout: { type: "string" } } });
  // Another review may be started meanwhile: this goes on with the one it began with.
  const review = reviewDir(values.review);
  if (values.timeout !== undefined && !(Number(values.timeout) >= 0 && values.timeout.trim())) fail(`mex wait: --timeout is a number of seconds, not "${values.timeout}"`);
  const until = values.timeout === undefined ? Infinity : Date.now() + Number(values.timeout) * 1000;
  const thread = values.timeout === undefined ? codexSession(Object.keys(AGENTS)) : undefined;
  if (thread) {
    // Whatever goes wrong here, the loop below meets it again, or can do without.
    const { later } = await send<{ later: boolean }>(review, "/wake", { thread, home: process.env.CODEX_HOME } satisfies WakeRequest).catch(() => ({ later: false }));
    if (later) return console.log(JSON.stringify({ type: "later", message: "End your turn now. When there is something to do, a message that starts with [mex] comes into this session." }));
  }
  // The user may have finished the review while no agent was there, and its server has stopped since: the note is still to be delivered.
  const finished = () => !!new SavedState(review).get().finished;
  const agent = nearestAgent(Object.keys(AGENTS))?.pid;
  for (let lost = 0; ; ) {
    const chunk = Math.max(0, Math.min(until - Date.now(), WAIT_CHUNK_MS));
    try {
      const event = await send<AgentEvent>(review, `/wait?timeout=${chunk}`, undefined, finished());
      lost = 0;
      if (event.type !== "timeout" || Date.now() >= until) return console.log(JSON.stringify(event));
      // The session it waits for is over, and it would keep the server running for nobody.
      if (agent && !alive(agent)) return;
    } catch (err) {
      // A server that died is started again, and has everything the last one had. Not for ever, if it keeps dying.
      if (++lost > 3 || !(err instanceof Unreachable)) fail(`mex wait: ${(err as Error).message}`);
    }
  }
}

async function answer(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: { review: { type: "string" } },
    allowPositionals: true,
  });
  const [id, ...rest] = positionals;
  if (!id || !/^\d+$/.test(id)) fail("mex answer: thread id is required");
  const text = rest.length > 0 ? rest.join(" ") : await readStdin();
  if (!text.trim()) fail("mex answer: empty text");
  await send(values.review, `/threads/${id}/answer`, { text }).catch((err) => fail(`mex answer: ${err.message}`));
  console.log(`mex: answered thread ${id}`);
}

/**
 * Asks the server for a route of the review (a POST when there is a `body`).
 * A server that died is started again; one that was stopped is not, since
 * somebody meant it to be: opening the review starts it.
 */
async function send<T>(review: string | undefined, route: string, body?: unknown, evenStopped = false): Promise<T> {
  const dir = reviewDir(review);
  const last = readServerInfo(dir);
  if (!last || (last.stopped && !evenStopped)) throw new Error("no server running (run `mex serve` first)");
  return ask<T>(await ensureServer(dir), apiUrl(path.basename(dir)) + route, body);
}

/**
 * Best effort: the URL is printed anyway. `$BROWSER` comes first because in a
 * VS Code dev container or Codespaces it is a helper that opens the page on the
 * host (through the forwarded port), while `xdg-open` is usually not installed.
 */
function openBrowser(url: string) {
  // On Windows the opener runs in a shell: `start` is a builtin of cmd, and `$BROWSER` may be a .cmd file, which
  // cannot be started without one. The command is one string, since arguments next to `shell` are deprecated
  // (DEP0190); the URL is our own and has nothing for cmd to interpret. The empty quotes are the window title
  // `start` takes first. No `windowsHide`: a detached process has no console to show, and the flag would ask the
  // browser to start hidden.
  const child = process.platform === "win32"
    ? spawn(`${process.env.BROWSER || 'start ""'} ${url}`, { stdio: "ignore", detached: true, shell: true })
    : spawn(process.env.BROWSER || (process.platform === "darwin" ? "open" : "xdg-open"), [url], { stdio: "ignore", detached: true });
  child.on("error", () => {}); // no opener (e.g. a container without xdg-open): not an error of `mex serve`
  child.unref();
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

main(process.argv.slice(2)).catch((err) => fail(String(err?.stack ?? err)));
