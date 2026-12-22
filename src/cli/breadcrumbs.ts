#!/usr/bin/env node
// `breadcrumbs` CLI of the mex-breadcrumbs plugin (plugins/breadcrumbs). Bundled
// with esbuild into plugins/breadcrumbs/dist/breadcrumbs.js as one standalone
// file: the plugin directory is copied on its own into Claude Code's cache.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendBreadcrumbs, breadcrumbsLocation, readBreadcrumbs } from "../hosts/local/store/breadcrumbs.ts";
import { validateBreadcrumb, type BreadcrumbInput } from "../core/breadcrumbs.ts";
import { runHook } from "./hooks.ts";

const USAGE = `Usage:
  breadcrumbs log < entry.json    log a decision (a JSON object or array) for the current branch
  breadcrumbs list                print the current branch's decision log
  breadcrumbs hook < event.json   Claude Code hook entry point (hooks/hooks.json)
`;

/** dist/breadcrumbs.js -> the plugin root. */
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMMAND = path.join(PLUGIN_ROOT, "exe", "breadcrumbs");

async function main([command, ...rest]: string[]) {
  if (rest.length > 0) fail(USAGE.trimEnd());
  switch (command) {
    case "log":
      return log();
    case "list":
      return list();
    case "hook":
      return hook();
    default:
      process.stderr.write(USAGE);
      process.exit(command === undefined || command === "help" ? 0 : 1);
  }
}

async function log() {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readStdin());
  } catch (err) {
    fail(`breadcrumbs log: stdin is not JSON: ${(err as Error).message}`);
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  if (entries.length === 0) fail("breadcrumbs log: empty array");
  const problems = entries.flatMap((e, i) => validateBreadcrumb(e).map((p) => (entries.length > 1 ? `entry ${i + 1}: ${p}` : p)));
  if (problems.length > 0) fail(`breadcrumbs log: ${problems.join("; ")}`);
  const where = await breadcrumbsLocation(process.cwd());
  if (!where) fail("breadcrumbs log: not in a git repository");
  if (!where.file) fail("breadcrumbs log: HEAD is detached; decisions are logged per branch, so check out a branch first");
  const file = (await appendBreadcrumbs(process.cwd(), entries as BreadcrumbInput[]))!;
  console.log(`breadcrumbs: logged ${entries.length} decision${entries.length > 1 ? "s" : ""} to ${path.relative(process.cwd(), file) || file}`);
}

async function list() {
  const where = await breadcrumbsLocation(process.cwd());
  if (!where) fail("breadcrumbs list: not in a git repository");
  if (!where.file) fail("breadcrumbs list: HEAD is detached; decisions are logged per branch");
  const entries = readBreadcrumbs(where.file);
  if (entries.length === 0) return console.log(`No decisions logged in ${where.file}`);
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
    const output = await runHook(JSON.parse(await readStdin()), COMMAND);
    if (output) console.log(JSON.stringify(output));
  } catch (err) {
    console.error(`breadcrumbs hook: ${(err as Error).message}`);
  }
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
