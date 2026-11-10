#!/usr/bin/env node
// `mex` CLI: the agent-agnostic side of the skill. See MVP.md, "Agent <-> UI loop".

import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REVIEWS_DIR, currentTarget, listRounds, startReview } from "../core/review.ts";
import { formatThreads, readThreadsFile } from "../core/threads.ts";
import { WORKTREE } from "../core/git.ts";
import { appendBreadcrumbs, breadcrumbsLocation, enableBreadcrumbs, readBreadcrumbs, validateBreadcrumb, type BreadcrumbInput } from "../core/breadcrumbs.ts";
import { runHook } from "../core/hooks.ts";
import { startServer, defaultUiDir, SERVER_INFO_FILE, type ServerInfo } from "../server/index.ts";

const USAGE = `Usage:
  mex start "<subject>" --target <name> --base <rev> --head <rev|${WORKTREE}> [--full] [--fresh]
                                            start a round of the review of <name>: the whole change, or the changes
                                            since the previous round when there is one (--full: the whole change anyway)
  git diff ... | mex start "<subject>"      start a round from a diff on stdin (always reviews the whole change)
  mex start --reuse [--clear]               keep the latest round's diff, refresh aspects.md; --clear also removes aspects/
  mex serve [--review <dir>] [--host H] [--port N] [--no-open] [--foreground] [--idle-timeout <minutes>]
  mex wait  [--timeout <seconds>]           print the next UI event as JSON (or {"type":"timeout"})
  mex answer <thread-id> [text]             reply to a comment thread (text from the argument or stdin)
  mex threads [--round NN]                  print the comments of a round (default: the latest) as markdown
  mex stop  [--review <dir>]
  mex customize                             copy the built-in prompts to .mex/ for editing
  mex breadcrumb < entry.json               log a decision (a JSON object or array) for the current branch
  mex breadcrumbs                           print the current branch's decision log
  mex breadcrumbs on                        turn decision logging on in this repository (creates .mex/breadcrumbs/)
  mex hook < event.json                     Claude Code hook entry point (hooks/hooks.json)

Options:
  --aspects <file>   prompt for full rounds (default: .mex/aspects.md in the project, else the built-in one)
  --followup <file>  prompt for incremental rounds (default: .mex/aspects-followup.md, else the built-in one)
  --review <dir>     target directory (default: the one \`mex start\` last used, in ./${REVIEWS_DIR})
  --host <addr>      interface to listen on (default: $MEX_HOST, else 127.0.0.1; 0.0.0.0 inside a container)
  --port <n>         port to listen on (default: $MEX_PORT, else a random free one)

The browser is opened with $BROWSER when it is set (VS Code dev containers and Codespaces set it).
`;

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROMPTS = ["aspects.md", "aspects-followup.md"];
const builtinPrompt = (name: string) => path.join(PACKAGE_ROOT, "skills", "mex", name);

async function main(argv: string[]) {
  const [command, ...rest] = argv;
  switch (command) {
    case "start":
      return start(rest);
    case "serve":
      return serve(rest);
    case "wait":
      return wait(rest);
    case "answer":
      return answer(rest);
    case "stop":
      return stop(rest);
    case "threads":
      return threads(rest);
    case "customize":
      return customize();
    case "breadcrumb":
      return breadcrumb();
    case "breadcrumbs":
      return breadcrumbs(rest);
    case "hook":
      return hook();
    default:
      process.stderr.write(USAGE);
      process.exit(command === undefined || command === "help" ? 0 : 1);
  }
}

async function start(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      reuse: { type: "boolean", default: false },
      clear: { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      fresh: { type: "boolean", default: false },
      target: { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      aspects: { type: "string" },
      followup: { type: "string" },
    },
    allowPositionals: true,
  });
  const subject = positionals.join(" ").trim();
  if (!subject && !values.reuse) fail("mex start: subject is required");
  const projectDir = process.cwd();
  const fromGit = Boolean(values.base || values.head);
  const patch = values.reuse || fromGit ? undefined : await readStdin();
  if (!values.reuse && !fromGit && !patch?.trim()) fail("mex start: empty diff on stdin");

  const result = await startReview({
    projectDir,
    subject,
    target: values.target,
    base: values.base,
    head: values.head,
    patch,
    aspectsFile: values.aspects ?? defaultPrompt(projectDir, "aspects.md"),
    followupFile: values.followup ?? defaultPrompt(projectDir, "aspects-followup.md"),
    full: values.full,
    fresh: values.fresh,
    reuse: values.reuse,
    clear: values.clear,
  }).catch((err) => fail(`mex start: ${err.message}`));
  const { dir, round } = result;
  console.log(`Review directory: ${dir}`);
  if (result.unchanged) {
    console.log(`Unchanged: nothing changed since round ${round.id}. Do not write aspects; run \`mex serve\` to reopen it with its discussion.`);
    return;
  }
  if (round.kind === "incremental") {
    console.log(`Round ${round.id}: incremental, reviews the changes since round ${round.since} (diff.patch); the whole change is in full.patch.`);
    console.log(`The previous round's discussion and summaries: ${path.join(dir, "previous.md")}`);
    if (round.baseMoved) console.log("The change was rebased since then: diff.patch is limited to the files of the change but may include upstream edits in them.");
  } else {
    console.log(`Round ${round.id}: reviews the whole change.`);
  }
  console.log(`Prompt file: ${result.aspectsFile}`);
  console.log(`Aspects to write (in ${path.join(dir, "aspects")}):`);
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

async function breadcrumb() {
  const text = await readStdin();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    fail(`mex breadcrumb: stdin is not JSON: ${(err as Error).message}`);
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  if (entries.length === 0) fail("mex breadcrumb: empty array");
  const problems = entries.flatMap((e, i) => validateBreadcrumb(e).map((p) => (entries.length > 1 ? `entry ${i + 1}: ${p}` : p)));
  if (problems.length > 0) fail(`mex breadcrumb: ${problems.join("; ")}`);
  const where = await breadcrumbsLocation(process.cwd());
  if (!where) fail("mex breadcrumb: not in a git repository");
  if (!where.enabled) fail("mex breadcrumb: logging is off in this repository (`mex breadcrumbs on` turns it on)");
  const file = (await appendBreadcrumbs(process.cwd(), entries as BreadcrumbInput[]))!;
  console.log(`mex: logged ${entries.length} breadcrumb${entries.length > 1 ? "s" : ""} to ${path.relative(process.cwd(), file) || file}`);
}

async function breadcrumbs(args: string[]) {
  if (args[0] === "on") {
    const where = await enableBreadcrumbs(process.cwd());
    if (!where) fail("mex breadcrumbs: not in a git repository");
    return console.log(`mex: decision logging is on in ${where.projectDir}; new Claude Code sessions there log to ${path.relative(where.projectDir, path.dirname(where.file))}/`);
  }
  if (args.length > 0) fail(`mex breadcrumbs: unknown argument ${args[0]}`);
  const where = await breadcrumbsLocation(process.cwd());
  if (!where) fail("mex breadcrumbs: not in a git repository");
  if (!where.enabled) return console.log("Decision logging is off in this repository (`mex breadcrumbs on` turns it on).");
  const entries = readBreadcrumbs(where.file);
  if (entries.length === 0) return console.log(`No breadcrumbs in ${where.file}`);
  for (const e of entries) {
    console.log(`## ${e.question}\n\n**${e.answer}** (${e.source}, ${e.time})\n`);
    if (e.reason) console.log(`${e.reason}\n`);
    for (const a of e.alternatives ?? []) console.log(`- not: ${a.option}${a.note ? ` - ${a.note}` : ""}`);
    if (e.files?.length) console.log(`\nFiles: ${e.files.join(", ")}`);
    console.log("");
  }
}

/** Never fails the agent's action: errors go to stderr, which Claude Code shows only in debug mode. */
async function hook() {
  try {
    const output = await runHook(JSON.parse(await readStdin()), path.join(PACKAGE_ROOT, "bin", "mex"));
    if (output) console.log(JSON.stringify(output));
  } catch (err) {
    console.error(`mex hook: ${(err as Error).message}`);
  }
}

async function threads(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string" }, round: { type: "string" } } });
  const dir = reviewDir(values.review);
  const round = values.round?.padStart(2, "0") ?? listRounds(dir).at(-1);
  if (!round || !existsSync(path.join(dir, round))) fail(`mex threads: no round ${values.round ?? ""} in ${dir}`);
  const file = readThreadsFile(path.join(dir, round));
  process.stdout.write(formatThreads(round, file.threads, file.note));
}

/** The target directory: `--review`, else the one `mex start` last worked on. */
function reviewDir(review: string | undefined): string {
  if (review) return path.resolve(review);
  const dir = currentTarget(process.cwd());
  if (!dir) fail(`mex: no review in ${REVIEWS_DIR} (run \`mex start\` first)`);
  return dir;
}

async function serve(args: string[]) {
  const { values } = parseArgs({
    args,
    allowNegative: true, // --no-open
    options: {
      review: { type: "string" },
      host: { type: "string", default: process.env.MEX_HOST || "127.0.0.1" },
      port: { type: "string", default: process.env.MEX_PORT || "0" },
      open: { type: "boolean", default: true },
      foreground: { type: "boolean", default: false },
      "idle-timeout": { type: "string", default: "30" },
    },
  });
  const dir = reviewDir(values.review);
  if (!existsSync(dir)) fail(`mex serve: ${dir} does not exist (run \`mex start\` first)`);
  const open = values.open;

  if (values.foreground) {
    const info = await startServer({
      reviewDir: dir,
      port: Number(values.port),
      host: values.host,
      uiDir: defaultUiDir(),
      idleTimeoutMs: Number(values["idle-timeout"]) * 60_000,
    });
    console.log(`mex: serving ${dir} at ${info.url}`);
    if (open) openBrowser(info.url);
    return;
  }

  // Background mode: a running server for this review is reused.
  const existing = await readServerInfo(dir);
  if (existing) {
    console.log(existing.url);
    if (open) openBrowser(existing.url);
    return;
  }
  const childArgs = [
    "serve", "--foreground", "--no-open",
    "--review", dir,
    "--host", values.host,
    "--port", values.port,
    "--idle-timeout", values["idle-timeout"],
  ];
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...childArgs], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  const info = await waitFor(() => readServerInfo(dir), 10_000);
  if (!info) fail("mex serve: server did not start");
  console.log(info.url);
  if (open) openBrowser(info.url);
}

async function stop(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string" } } });
  const info = await readServerInfo(reviewDir(values.review));
  if (!info) return console.log("mex: no server running");
  try {
    process.kill(info.pid, "SIGTERM");
    console.log(`mex: stopped server ${info.url}`);
  } catch {
    console.log("mex: server already gone");
  }
}

async function wait(args: string[]) {
  const { values } = parseArgs({
    args,
    options: { review: { type: "string" }, timeout: { type: "string", default: "50" } },
  });
  const info = await requireServer(values.review);
  const res = await fetch(`${info.url}api/wait?timeout=${Number(values.timeout) * 1000}`);
  console.log(JSON.stringify(await res.json()));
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
  const info = await requireServer(values.review);
  const res = await fetch(`${info.url}api/threads/${id}/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) fail(`mex answer: ${(await res.json()).error ?? res.status}`);
  console.log(`mex: answered thread ${id}`);
}

async function requireServer(review: string | undefined): Promise<ServerInfo> {
  const info = await readServerInfo(reviewDir(review));
  if (!info) fail("mex: no server running (run `mex serve` first)");
  return info;
}

async function readServerInfo(reviewDir: string): Promise<ServerInfo | null> {
  const file = path.join(reviewDir, SERVER_INFO_FILE);
  if (!existsSync(file)) return null;
  const info: ServerInfo = JSON.parse(await readFile(file, "utf8"));
  try {
    process.kill(info.pid, 0); // alive?
    return info;
  } catch {
    return null; // stale file from a crashed server
  }
}

async function waitFor<T>(probe: () => Promise<T | null>, timeoutMs: number): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await probe();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

/**
 * Best effort: the URL is printed anyway. `$BROWSER` comes first because in a
 * VS Code dev container or Codespaces it is a helper that opens the page on the
 * host (through the forwarded port), while `xdg-open` is usually not installed.
 */
function openBrowser(url: string) {
  const cmd = process.env.BROWSER
    || (process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open");
  const child = spawn(cmd, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" });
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
