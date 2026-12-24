#!/usr/bin/env node

// src/cli/breadcrumbs.ts
import path3 from "node:path";
import { fileURLToPath } from "node:url";

// src/hosts/local/store/breadcrumbs.ts
import { existsSync as existsSync2, readFileSync } from "node:fs";
import { appendFile as appendFile2, mkdir as mkdir2 } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path2 from "node:path";

// src/core/breadcrumbs.ts
var SOURCES = ["asked", "discussed", "default", "plan"];
function breadcrumbsName(branch) {
  return [...new TextEncoder().encode(branch)].map((byte) => /[A-Za-z0-9._-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");
}
function validateBreadcrumb(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return ["expected a JSON object"];
  const b = input;
  const problems = [];
  const text = (key, required) => {
    if (b[key] === void 0 && !required) return;
    if (typeof b[key] !== "string" || !b[key].trim()) problems.push(`"${key}" must be a non-empty string`);
  };
  if (!SOURCES.includes(b.source)) problems.push(`"source" must be one of ${SOURCES.join(", ")}`);
  text("question", true);
  text("answer", true);
  text("reason", false);
  text("details", false);
  text("session", false);
  if (b.files !== void 0 && !(Array.isArray(b.files) && b.files.every((f) => typeof f === "string"))) {
    problems.push(`"files" must be an array of strings`);
  }
  if (b.alternatives !== void 0) {
    const ok = Array.isArray(b.alternatives) && b.alternatives.every((a) => typeof a === "object" && a !== null && typeof a.option === "string" && (a.note === void 0 || typeof a.note === "string"));
    if (!ok) problems.push(`"alternatives" must be an array of {"option": string, "note"?: string}`);
  }
  const known = /* @__PURE__ */ new Set(["source", "question", "answer", "reason", "alternatives", "files", "details", "session"]);
  for (const key of Object.keys(b)) if (!known.has(key)) problems.push(`unknown field "${key}"`);
  return problems;
}
function parseBreadcrumbs(log2) {
  return log2.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const entry = JSON.parse(line);
      return isBreadcrumb(entry) ? [entry] : [];
    } catch {
      return [];
    }
  });
}
function isBreadcrumb(entry) {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
  const { id, time, head, ...input } = entry;
  return typeof id === "string" && typeof time === "string" && (head === void 0 || typeof head === "string") && validateBreadcrumb(input).length === 0;
}

// src/engine/git/git.ts
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
async function git(cwd, args, env) {
  const { stdout } = await promisify(execFile)("git", args, { cwd, maxBuffer: 256 * 1024 * 1024, env: env && { ...process.env, ...env }, windowsHide: true });
  return stdout;
}
async function currentBranch(cwd) {
  return (await git(cwd, ["branch", "--show-current"]).catch(() => "")).trim() || null;
}
async function excludeFromGit(projectDir, entry) {
  let exclude;
  try {
    exclude = path.resolve(projectDir, (await git(projectDir, ["rev-parse", "--git-path", "info/exclude"])).trim());
  } catch {
    return false;
  }
  const current = existsSync(exclude) ? await readFile(exclude, "utf8") : "";
  if (current.split("\n").some((l) => l.trim() === entry || l.trim() === ".mex/")) return true;
  await mkdir(path.dirname(exclude), { recursive: true });
  await appendFile(exclude, (current.endsWith("\n") || current === "" ? "" : "\n") + entry + "\n");
  return true;
}

// src/hosts/local/store/breadcrumbs.ts
var BREADCRUMBS_DIR = ".mex/breadcrumbs";
async function breadcrumbsLocation(cwd) {
  let projectDir;
  try {
    projectDir = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    return null;
  }
  const branch = await currentBranch(projectDir);
  return { projectDir, branch, file: branch === null ? null : breadcrumbsFile(projectDir, branch) };
}
function breadcrumbsFile(projectDir, branch) {
  return path2.join(projectDir, BREADCRUMBS_DIR, breadcrumbsName(branch) + ".jsonl");
}
async function appendBreadcrumbs(cwd, inputs) {
  const where = await breadcrumbsLocation(cwd);
  if (!where?.file) return null;
  const valid = inputs.filter((input) => validateBreadcrumb(input).length === 0);
  if (valid.length === 0) return where.file;
  const head = (await git(where.projectDir, ["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")).trim() || void 0;
  const time = (/* @__PURE__ */ new Date()).toISOString();
  const lines = valid.map((input) => JSON.stringify({ id: randomBytes(4).toString("hex"), time, ...input, head }));
  await mkdir2(path2.dirname(where.file), { recursive: true });
  await excludeFromGit(where.projectDir, `${BREADCRUMBS_DIR}/`);
  await appendFile2(where.file, lines.join("\n") + "\n");
  return where.file;
}
function readBreadcrumbs(file) {
  return existsSync2(file) ? parseBreadcrumbs(readFileSync(file, "utf8")) : [];
}

// src/cli/hooks.ts
var READ_ONLY_AGENTS = ["Explore", "Plan", "web-fetch", "claude-code-guide", "statusline-setup"];
async function runHook(event, command) {
  const cwd = event.cwd || process.cwd();
  switch (event.hook_event_name) {
    case "SubagentStart":
      if (READ_ONLY_AGENTS.includes(event.agent_type ?? "")) return null;
    // falls through
    case "SessionStart":
      if (!await breadcrumbsLocation(cwd)) return null;
      return { hookSpecificOutput: { hookEventName: event.hook_event_name, additionalContext: sessionContext(command) } };
    case "PostToolUse":
      await appendBreadcrumbs(cwd, breadcrumbsFromToolUse(event));
      return null;
    default:
      return null;
  }
}
function breadcrumbsFromToolUse(event) {
  const session = event.session_id || void 0;
  if (event.tool_name === "AskUserQuestion") {
    const questions = event.tool_response?.questions ?? event.tool_input?.questions ?? [];
    const answers = event.tool_response?.answers ?? event.tool_input?.answers ?? {};
    const annotations = event.tool_response?.annotations ?? event.tool_input?.annotations ?? {};
    return questions.flatMap((q) => {
      const answer = answers[q?.question];
      if (typeof q?.question !== "string" || typeof answer !== "string" || !answer.trim()) return [];
      const options = Array.isArray(q.options) ? q.options : [];
      const picked = (label) => answer === label || answer.split(", ").includes(label);
      const alternatives = options.filter((o) => typeof o?.label === "string" && !picked(o.label)).map((o) => o.description ? { option: o.label, note: o.description } : { option: o.label });
      const chosen = options.filter((o) => picked(o.label) && o.description).map((o) => o.description);
      const notes = annotations[q.question]?.notes?.trim();
      return [{
        source: "asked",
        question: q.question,
        answer,
        ...notes ? { reason: notes } : {},
        ...alternatives.length ? { alternatives } : {},
        ...chosen.length ? { details: chosen.join("\n\n") } : {},
        ...session ? { session } : {}
      }];
    });
  }
  if (event.tool_name === "ExitPlanMode") {
    const plan = event.tool_input?.plan ?? event.tool_response?.plan;
    if (typeof plan !== "string" || !plan.trim()) return [];
    const title = plan.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "An approved plan";
    return [{ source: "plan", question: "Which implementation plan was approved?", answer: title, details: plan.trim(), ...session ? { session } : {} }];
  }
  return [];
}
function sessionContext(command) {
  if (/\s/.test(command)) command = `"${command}"`;
  return `mex breadcrumbs: this project keeps a log of the decisions that steer an implementation, so the code review can check them. Whenever you settle an open question while working on the code (the user answered it in conversation or while planning, or you picked a default on your own: behaviour in an edge case, naming, a data shape, a library, error handling, what is in or out of scope), log it right away:

${command} log <<'EOF'
{"source": "default", "question": "...", "answer": "...", "reason": "...", "alternatives": [{"option": "...", "note": "why not"}], "files": ["src/..."]}
EOF

- "source": "discussed" when the user decided in conversation, "default" when you decided. Answers picked in AskUserQuestion and approved plans are logged automatically; do not log them again.
- Log decisions a reviewer could reasonably disagree with, not the ones the code or the request forced. One decision per entry; phrase the question so it reads on its own, without this conversation.
- "reason", "alternatives" and "files" are optional, but they are what makes an entry reviewable. A JSON array logs several entries at once.
- Log as you go, not at the end of the task; a decision you revise gets a new entry. Keep the quoted delimiter so the shell leaves the JSON alone.
- An entry goes to the log of the branch checked out in your working directory at that moment. If the work gets its own branch, switch to it before you log the first decision.`;
}

// src/cli/breadcrumbs.ts
var USAGE = `Usage:
  breadcrumbs log < entry.json    log a decision (a JSON object or array) for the current branch
  breadcrumbs list                print the current branch's decision log
  breadcrumbs hook < event.json   Claude Code hook entry point (hooks/hooks.json)
`;
var PLUGIN_ROOT = path3.resolve(path3.dirname(fileURLToPath(import.meta.url)), "..");
var COMMAND = path3.join(PLUGIN_ROOT, "exe", "breadcrumbs");
async function main([command, ...rest]) {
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
      process.exit(command === void 0 || command === "help" ? 0 : 1);
  }
}
async function log() {
  let parsed;
  try {
    parsed = JSON.parse(await readStdin());
  } catch (err) {
    fail(`breadcrumbs log: stdin is not JSON: ${err.message}`);
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  if (entries.length === 0) fail("breadcrumbs log: empty array");
  const problems = entries.flatMap((e, i) => validateBreadcrumb(e).map((p) => entries.length > 1 ? `entry ${i + 1}: ${p}` : p));
  if (problems.length > 0) fail(`breadcrumbs log: ${problems.join("; ")}`);
  const where = await breadcrumbsLocation(process.cwd());
  if (!where) fail("breadcrumbs log: not in a git repository");
  if (!where.file) fail("breadcrumbs log: HEAD is detached; decisions are logged per branch, so check out a branch first");
  const file = await appendBreadcrumbs(process.cwd(), entries);
  console.log(`breadcrumbs: logged ${entries.length} decision${entries.length > 1 ? "s" : ""} to ${path3.relative(process.cwd(), file) || file}`);
}
async function list() {
  const where = await breadcrumbsLocation(process.cwd());
  if (!where) fail("breadcrumbs list: not in a git repository");
  if (!where.file) fail("breadcrumbs list: HEAD is detached; decisions are logged per branch");
  const entries = readBreadcrumbs(where.file);
  if (entries.length === 0) return console.log(`No decisions logged in ${where.file}`);
  for (const e of entries) {
    console.log(`## ${e.question}

**${e.answer}** (${e.source}, ${e.time})
`);
    if (e.reason) console.log(`${e.reason}
`);
    for (const a of e.alternatives ?? []) console.log(`- not: ${a.option}${a.note ? ` - ${a.note}` : ""}`);
    if (e.files?.length) console.log(`
Files: ${e.files.join(", ")}`);
    console.log("");
  }
}
async function hook() {
  try {
    const output = await runHook(JSON.parse(await readStdin()), COMMAND);
    if (output) console.log(JSON.stringify(output));
  } catch (err) {
    console.error(`breadcrumbs hook: ${err.message}`);
  }
}
async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
function fail(message) {
  console.error(message);
  process.exit(1);
}
main(process.argv.slice(2)).catch((err) => fail(String(err?.stack ?? err)));
