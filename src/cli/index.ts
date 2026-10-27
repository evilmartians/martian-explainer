#!/usr/bin/env node
// `mex` CLI: the agent-agnostic side of the skill. See MVP.md, "Agent <-> UI loop".

import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REVIEW_DIR, startReview } from "../core/review.ts";
import { startServer, defaultUiDir, SERVER_INFO_FILE, type ServerInfo } from "../server/index.ts";

const USAGE = `Usage:
  git diff ... | mex start "<subject>"      create the review directory from a diff on stdin
  mex start --reuse [--clear]               keep diff.patch and subject, refresh aspects.md; --clear also removes aspects/
  mex serve [--review <dir>] [--port N] [--no-open] [--foreground] [--idle-timeout <minutes>]
  mex wait  [--timeout <seconds>]           print the next UI event as JSON (or {"type":"timeout"})
  mex answer <thread-id> [text]             reply to a comment thread (text from the argument or stdin)
  mex stop  [--review <dir>]
  mex customize                             copy the built-in prompt to .mex/aspects.md for editing

Options:
  --aspects <file>   prompt file to use (default: .mex/aspects.md in the project, else the built-in one)
  --review <dir>     review directory (default: ./${REVIEW_DIR})
`;

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILTIN_ASPECTS = path.join(PACKAGE_ROOT, "skills", "mex", "aspects.md");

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
    case "customize":
      return customize();
    default:
      process.stderr.write(USAGE);
      process.exit(command === undefined || command === "help" ? 0 : 1);
  }
}

async function start(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: { reuse: { type: "boolean", default: false }, clear: { type: "boolean", default: false }, aspects: { type: "string" } },
    allowPositionals: true,
  });
  const subject = positionals.join(" ").trim();
  if (!subject && !values.reuse) fail("mex start: subject is required");
  const projectDir = process.cwd();
  const aspectsFile = values.aspects ?? defaultAspectsFile(projectDir);
  const patch = values.reuse ? undefined : await readStdin();
  if (!values.reuse && !patch?.trim()) fail("mex start: empty diff on stdin");

  const { dir, aspects } = await startReview({ projectDir, subject, patch, aspectsFile, reuse: values.reuse, clear: values.clear });
  console.log(`Review directory: ${dir}`);
  console.log(`Prompt file: ${aspectsFile}`);
  console.log(`Aspects to write (in ${path.join(dir, "aspects")}):`);
  for (const a of aspects) console.log(`  ${a.file}  # ${a.question}`);
}

function defaultAspectsFile(projectDir: string): string {
  const local = path.join(projectDir, ".mex", "aspects.md");
  return existsSync(local) ? local : BUILTIN_ASPECTS;
}

async function customize() {
  const target = path.join(process.cwd(), ".mex", "aspects.md");
  if (existsSync(target)) fail(`mex customize: ${target} already exists`);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(BUILTIN_ASPECTS, target);
  console.log(`Prompt file: ${target}`);
}

async function serve(args: string[]) {
  const { values } = parseArgs({
    args,
    allowNegative: true, // --no-open
    options: {
      review: { type: "string", default: REVIEW_DIR },
      port: { type: "string", default: "0" },
      open: { type: "boolean", default: true },
      foreground: { type: "boolean", default: false },
      "idle-timeout": { type: "string", default: "30" },
    },
  });
  const reviewDir = path.resolve(values.review);
  if (!existsSync(reviewDir)) fail(`mex serve: ${reviewDir} does not exist (run \`mex start\` first)`);
  const open = values.open;

  if (values.foreground) {
    const info = await startServer({
      reviewDir,
      port: Number(values.port),
      uiDir: defaultUiDir(),
      idleTimeoutMs: Number(values["idle-timeout"]) * 60_000,
    });
    console.log(`mex: serving ${reviewDir} at ${info.url}`);
    if (open) openBrowser(info.url);
    return;
  }

  // Background mode: a running server for this review is reused.
  const existing = await readServerInfo(reviewDir);
  if (existing) {
    console.log(existing.url);
    if (open) openBrowser(existing.url);
    return;
  }
  const childArgs = [
    "serve", "--foreground", "--no-open",
    "--review", reviewDir,
    "--port", values.port,
    "--idle-timeout", values["idle-timeout"],
  ];
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...childArgs], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  const info = await waitFor(() => readServerInfo(reviewDir), 10_000);
  if (!info) fail("mex serve: server did not start");
  console.log(info.url);
  if (open) openBrowser(info.url);
}

async function stop(args: string[]) {
  const { values } = parseArgs({ args, options: { review: { type: "string", default: REVIEW_DIR } } });
  const info = await readServerInfo(path.resolve(values.review));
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
    options: { review: { type: "string", default: REVIEW_DIR }, timeout: { type: "string", default: "50" } },
  });
  const info = await requireServer(values.review);
  const res = await fetch(`${info.url}api/wait?timeout=${Number(values.timeout) * 1000}`);
  console.log(JSON.stringify(await res.json()));
}

async function answer(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: { review: { type: "string", default: REVIEW_DIR } },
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

async function requireServer(review: string): Promise<ServerInfo> {
  const info = await readServerInfo(path.resolve(review));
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

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  spawn(cmd, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" }).unref();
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
