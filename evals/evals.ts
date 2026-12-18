// Records tasks implemented by an agent as snapshots, and runs mex on them:
// see README.md.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(EVALS);
const IMAGE = "mex-evals";
/** The port of mex inside the container; each run gets a free one on the host. */
const PORT = 3719;

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const USAGE = `Usage:
  pnpm evals record --dir <clone> --task <prompt file> [options]
                                  have an agent implement the task in a project and save a snapshot;
                                  the project is a git repository you have cloned
    --dockerfile <file>           what must be on the machine, beyond Node and Chromium
    --install <command>           what prepares the project, once: "npm ci"
    --start <command>             what must be running, before the agent and again in every review:
                                  "npm run dev &"
    --model <model>               the model that implements the task
  pnpm evals run <snapshot> [options]
                                  review a snapshot; its name may be cut short (a project, or a project and a task):
                                  the newest match is taken
    --mex <commit or directory>   the mex to use: a branch or commit, or another checkout with its uncommitted
                                  changes (default: this checkout with its uncommitted changes)
    --model <model>               the model that reviews, writes the slices and answers comments
    --effort <level>              its effort: ${EFFORTS.join(", ")}
    --aspects <file>              a prompt to use instead of the built-in aspects.md
    --fresh-session               do not resume the session that implemented the task
    --no-open                     do not open the browser
  pnpm evals list                 list the snapshots

Snapshots are kept in $MEX_EVALS_SNAPSHOTS, a directory outside the mex repository.
Claude Code signs in with $CLAUDE_CODE_OAUTH_TOKEN (from \`claude setup-token\`) or $ANTHROPIC_API_KEY.
`;

/** What the container knows about a recording. */
interface Recorded {
  session: string;
  base: string;
  claudeCode: string;
  models: string[];
  costUsd?: number;
  summary?: string;
}

/** `snapshot.json`, next to the `files.tar.gz` it describes. */
interface Snapshot extends Recorded {
  version: 1;
  /** Called `app` in snapshots recorded before `start` existed. */
  project: {
    /** The name of the clone's directory. */
    name: string;
    /** Ran once before the agent started; empty when there was nothing to install. */
    install: string;
    /** Runs before the agent in the recording and in every review; empty when nothing has to be running. */
    start: string;
  };
  /** The one given with --dockerfile, so that a run needs nothing but the snapshot. */
  dockerfile?: string;
  /** The name of the prompt file. */
  task: string;
  prompt: string;
  /** The mex checkout the prompt and the breadcrumbs plugin came from. */
  mexCommit: string;
  recordedAt: string;
}

async function main([command, ...args]: string[]) {
  switch (command) {
    case "record":
      return record(args);
    case "run":
      return run(args);
    case "list":
      for (const name of snapshotNames()) console.log(name);
      return;
    default:
      process.stderr.write(USAGE);
      process.exit(command === undefined || command === "help" ? 0 : 1);
  }
}

async function record(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      dir: { type: "string" },
      task: { type: "string" },
      install: { type: "string", default: "" },
      start: { type: "string", default: "" },
      dockerfile: { type: "string" },
      model: { type: "string" },
    },
  });
  if (!values.dir) fail("Say which project to record in: --dir <path to your clone of it>");
  if (!values.task) fail("Say what the agent is to implement: --task <file with the prompt>");
  const snapshots = snapshotsDir();
  const source = path.resolve(values.dir);
  if (!existsSync(path.join(source, ".git"))) fail(`No git repository at ${source}`);
  const prompt = readText(values.task);
  if (!prompt.trim()) fail(`${values.task} is empty`);
  const dockerfile = values.dockerfile === undefined ? undefined : readText(values.dockerfile);
  const project = { name: nameOf(path.basename(source)), install: values.install, start: values.start };
  const task = nameOf(path.parse(values.task).name);
  const credentials = credentialArgs();
  const image = buildImage(dockerfile);
  const mex = resolveMex(undefined);

  const name = `${project.name}-${task}-${nameOf(values.model ?? "default")}-${timestamp()}`;
  // Only a complete snapshot gets its name.
  const dir = mkdtempSync(path.join(snapshots, ".recording-"));
  chmodSync(dir, 0o777);
  // What the container gets; not part of the snapshot.
  const input = path.join(dir, "input");
  const breadcrumbs = path.join(input, "breadcrumbs");
  // However this ends before that, nothing is left behind.
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", clean);
  buildMex(mex, (built) => cpSync(path.join(built, "plugins/breadcrumbs"), breadcrumbs, { recursive: true }));
  cloneProject(source, path.join(input, "project"));
  writeFileSync(path.join(input, "task.md"), prompt);

  // Carries the project from the container that installs it to the one the agent works in. All of
  // /work, for pnpm: it keeps its store at the top of the disk, which must not be the project itself.
  const container = `mex-eval-record-${process.pid}`;
  process.once("exit", () => spawnSync("docker", ["volume", "rm", "--force", container], { stdio: "ignore" }));
  const prepared = await docker([
    "run", "--rm", "--init", "--name", `${container}-prepare`,
    "-e", `INSTALL=${project.install}`,
    "-v", `${path.join(input, "project")}:/eval/project:ro`,
    "-v", `${container}:/work`,
    image, "/eval/bin/prepare.sh",
  ]);
  if (prepared !== 0) process.exit(prepared);
  const code = await docker([
    "run", "--rm", "--init", "--name", container, ...credentials,
    "-e", `MODEL=${values.model ?? ""}`, "-e", `START=${project.start}`,
    "-v", `${container}:/work`,
    "-v", `${path.join(input, "task.md")}:/eval/task.md:ro`,
    "-v", `${breadcrumbs}:/eval/breadcrumbs:ro`,
    "-v", `${dir}:/eval/out`,
    image, "/eval/bin/record.sh",
  ]);
  if (code !== 0) process.exit(code);
  rmSync(input, { recursive: true });

  const recordedFile = path.join(dir, "recorded.json");
  const recorded: Recorded = JSON.parse(readFileSync(recordedFile, "utf8"));
  const snapshot: Snapshot = { version: 1, project, dockerfile, task, prompt, mexCommit: mex.commit, recordedAt: new Date().toISOString(), ...recorded };
  writeFileSync(path.join(dir, "snapshot.json"), JSON.stringify(snapshot, null, 2) + "\n");
  rmSync(recordedFile);
  chmodSync(dir, 0o755);
  renameSync(dir, path.join(snapshots, name));
  process.off("exit", clean);
  const said = recorded.summary?.trim() || "(nothing)";
  console.log(`\nWhat the agent said about its work:\n\n${said.replace(/^(?=.)/gm, "  ")}\n`);
  console.log(`Snapshot: ${path.join(snapshots, name)}`);
  console.log(`Review it: pnpm evals run ${name}`);
}

/**
 * The committed state of the repository at `source`, with the history of its
 * checked-out branch. A snapshot is shared, so what is not committed stays
 * out, and so do other branches and the paths of this machine.
 */
function cloneProject(source: string, target: string) {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  if (git(source, "status", "--porcelain")) console.log(`Note: ${source} has uncommitted changes; they are not part of the recording.`);
  quietly("git", ["clone", "--quiet", "--no-local", "--single-branch", "--no-tags", source, target], EVALS);
  // Decisions are logged per branch, so a detached HEAD gets one.
  if (!git(target, "branch", "--show-current")) git(target, "switch", "--quiet", "-c", "main");
  git(target, "remote", "remove", "origin");
  rmSync(path.join(target, ".git/logs"), { recursive: true, force: true });
}

async function run(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowNegative: true, // --no-open
    options: {
      mex: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      aspects: { type: "string" },
      "fresh-session": { type: "boolean", default: false },
      open: { type: "boolean", default: true },
    },
    allowPositionals: true,
  });
  const [wanted] = positionals;
  if (!wanted || positionals.length > 1) fail(USAGE);
  // Claude Code only warns about an unknown one, where nobody would see it.
  if (values.effort && !EFFORTS.includes(values.effort)) fail(`--effort is one of ${EFFORTS.join(", ")}`);
  if (values.aspects) readText(values.aspects);
  const name = findSnapshot(wanted);
  const snapshot = readSnapshot(name);
  const credentials = credentialArgs();
  const mex = resolveMex(values.mex);
  const image = buildImage(snapshot.dockerfile);

  // What the container works with: the plugin, the review's files and the agent's log.
  // Nothing of a run is kept: its result is the live review.
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), "mex-eval-run-"));
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", clean);
  const reviews = path.join(dir, "reviews");
  mkdirSync(reviews);
  chmodSync(reviews, 0o777);
  chmodSync(dir, 0o777);
  const plugin = path.join(dir, "mex");
  buildMex(mex, (built) => {
    // `bin` is what `exe` was called before.
    for (const entry of [".claude-plugin", "exe", "bin", "skills", "dist", "package.json"]) {
      if (existsSync(path.join(built, entry))) cpSync(path.join(built, entry), path.join(plugin, entry), { recursive: true });
    }
  });
  if (values.aspects) cpSync(values.aspects, path.join(plugin, "skills/mex/aspects.md"));
  const { model, effort, aspects, "fresh-session": freshSession } = values;
  const settings = { mex: values.mex, model, effort, aspects, freshSession: freshSession || undefined };
  // In the title of the review, to tell the pages of several runs apart.
  const short = { ...settings, mex: values.mex && mex.worktree ? path.basename(mex.dir) : values.mex, aspects: aspects && path.basename(aspects) };
  const label = Object.entries(short).filter(([, value]) => value).map(([key, value]) => (value === true ? "fresh session" : `${key} ${value}`)).join(", ");

  const container = `mex-eval-${path.basename(dir).slice(-6).toLowerCase()}-${process.pid}`;
  // The agent may have committed its work or not: the base commit covers both.
  const request = `the change from commit ${snapshot.base} to the working tree (target "eval", base ${snapshot.base}, head WORKTREE, subject "${snapshot.task}${label && ` (${label})`}")`;
  const ended = docker([
    "run", "--rm", "--init", "--name", container, ...credentials,
    "-p", `127.0.0.1::${PORT}`, "-e", "MEX_HOST=0.0.0.0", "-e", `MEX_PORT=${PORT}`,
    "-e", `SESSION=${snapshot.session}`, "-e", `REQUEST=${request}`, "-e", `START=${snapshot.project?.start ?? ""}`,
    "-e", `MODEL=${model ?? ""}`, "-e", `EFFORT=${effort ?? ""}`,
    "-e", `OWN_ASPECTS=${aspects ? 1 : ""}`, "-e", `FRESH_SESSION=${freshSession ? 1 : ""}`,
    // For the sessions mex starts itself, to write the slices and answer comments.
    ...(model ? ["-e", `ANTHROPIC_MODEL=${model}`] : []),
    ...(effort ? ["-e", `CLAUDE_CODE_EFFORT_LEVEL=${effort}`] : []),
    "-v", `${path.join(snapshotsDir(), name)}:/eval/snapshot:ro`,
    "-v", `${plugin}:/eval/mex:ro`,
    "-v", `${dir}:/eval/out`,
    "-v", `${reviews}:/work/app/.mex/reviews`,
    image, "/eval/bin/run.sh",
  ]);
  let code: number | undefined;
  void ended.then((c) => (code = c));
  console.log(`Starting the review of ${name}${label && ` with ${label}`}...`);
  while (code === undefined) {
    const url = hostUrl(container);
    if (url && (await fetch(url, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false))) {
      console.log(`Review UI: ${url}\nIt stays open until you press "Finish review" there or Ctrl+C here.`);
      if (values.open) spawnSync(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" });
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  process.exit(await ended);
}

/** Runs docker in the foreground; Ctrl+C reaches it through the terminal, and this process stays to clean up. */
function docker(args: string[]): Promise<number> {
  const child = spawn("docker", args, { stdio: ["ignore", "inherit", "inherit"] });
  const ignore = () => {};
  process.on("SIGINT", ignore);
  // A plain `kill` does not come from the terminal, so it is passed on.
  const terminate = () => void child.kill("SIGTERM");
  process.on("SIGTERM", terminate);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      process.off("SIGINT", ignore);
      process.off("SIGTERM", terminate);
      resolve(code ?? 1);
    });
  });
}

function hostUrl(container: string): string | undefined {
  const { stdout, status } = spawnSync("docker", ["port", container, String(PORT)], { encoding: "utf8" });
  const port = status === 0 && stdout.match(/:(\d+)\s*$/m)?.[1];
  return port ? `http://localhost:${port}/` : undefined;
}

/**
 * The variable is named and its value left to the environment, so the secret
 * is not in the arguments of a process. With both set Claude Code would take
 * the API key, so only the token is passed.
 */
function credentialArgs(): string[] {
  const name = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"].find((n) => process.env[n]);
  if (!name) fail("Set CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) or ANTHROPIC_API_KEY first.");
  return ["-e", name];
}

/**
 * Builds the image and returns its name. A project that needs more than the
 * image has brings a Dockerfile that starts from it.
 */
function buildImage(dockerfile: string | undefined): string {
  console.log("Building the image...");
  quietly("docker", ["build", "-t", IMAGE, "."], EVALS);
  if (!dockerfile) return IMAGE;
  // Named after its content: each snapshot may come with another one.
  const image = `${IMAGE}-own:${createHash("sha256").update(dockerfile).digest("hex").slice(0, 12)}`;
  quietly("docker", ["build", "-t", image, "-"], EVALS, dockerfile);
  return image;
}

/** A version of mex to build. */
interface MexSource {
  /** The checkout it comes from, or any checkout that has the commit. */
  dir: string;
  /** Marked with "-dirty" when the checkout's uncommitted changes are included. */
  commit: string;
  /** The files as they are in `dir`, and not those of `commit`. */
  worktree: boolean;
}

/** What `--mex` names: a branch or commit, else the directory of a checkout; this checkout when it is left out. */
function resolveMex(wanted: string | undefined): MexSource {
  if (wanted) {
    const { status, stdout } = spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${wanted}^{commit}`], { cwd: ROOT, encoding: "utf8" });
    if (status === 0) return { dir: ROOT, commit: stdout.trim(), worktree: false };
    if (!existsSync(path.join(wanted, "src/cli/index.ts"))) fail(`--mex ${wanted}: neither a commit of this repository nor a checkout of mex`);
  }
  const dir = path.resolve(wanted ?? ROOT);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  return { dir, commit: git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "-dirty" : ""), worktree: true };
}

/**
 * Builds mex in a directory of its own, which `take` copies the result from:
 * the checkout's `dist` may be in use, or being built by another command.
 */
function buildMex(mex: MexSource, take: (built: string) => void) {
  console.log(`Building mex ${mex.commit.replace(/^(.{8})[^-]*/, "$1")}...`);
  // Outside the checkout, whose pnpm workspace would take it in.
  const dir = mkdtempSync(path.join(tmpdir(), "mex-build-"));
  // Also when a step fails, which exits the process.
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", clean);
  if (mex.worktree) {
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: mex.dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    for (const file of new Set(files.split("\0"))) {
      // A deleted file is still listed until the deletion is staged.
      if (file && existsSync(path.join(mex.dir, file))) cpSync(path.join(mex.dir, file), path.join(dir, file));
    }
  } else {
    const archive = path.join(dir, "source.tar");
    quietly("git", ["archive", "-o", archive, mex.commit], mex.dir);
    quietly("tar", ["-xf", archive], dir);
  }
  if (!existsSync(path.join(dir, "pnpm-lock.yaml"))) fail("This mex is too old to build here: it does not use pnpm.");
  quietly("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], dir);
  quietly("pnpm", ["run", "build"], dir);
  take(dir);
  process.off("exit", clean);
  clean();
}

/** Shows the output of a command only when it fails. */
function quietly(command: string, args: string[], cwd: string, input?: string) {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (status !== 0) fail(`${command} ${args.join(" ")} failed:\n${error?.message ?? stdout + stderr}`);
}

/** Where the snapshots are: outside this repository, so that all checkouts of mex use the same ones and they can be shared. */
function snapshotsDir(): string {
  const dir = process.env.MEX_EVALS_SNAPSHOTS;
  if (!dir) fail("Say where the snapshots are kept: export MEX_EVALS_SNAPSHOTS=<a directory outside the mex repository>");
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) fail(`MEX_EVALS_SNAPSHOTS: no directory ${dir}`);
  return path.resolve(dir);
}

function snapshotNames(): string[] {
  const dir = snapshotsDir();
  return readdirSync(dir).filter((name) => existsSync(path.join(dir, name, "snapshot.json")) && !name.startsWith(".")).sort();
}

function readSnapshot(name: string): Snapshot {
  return JSON.parse(readFileSync(path.join(snapshotsDir(), name, "snapshot.json"), "utf8"));
}

function findSnapshot(wanted: string): string {
  const found = snapshotNames()
    .filter((name) => name.startsWith(wanted))
    .map((name) => ({ name, recordedAt: readSnapshot(name).recordedAt }))
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
    .at(-1);
  if (!found) fail(`No snapshot ${wanted} in ${snapshotsDir()}. Record one: pnpm evals record --dir <clone> --task <prompt file>`);
  return found.name;
}

function readText(file: string): string {
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) fail(`No file ${file}`);
  return readFileSync(file, "utf8");
}

/** `text` as a part of a snapshot's name. Names that start with a dot are unfinished recordings. */
function nameOf(text: string): string {
  return text.replace(/[^\w.-]+/g, "_").replace(/^\.+/, "");
}

/** Local time, as in 20261216-1504. */
function timestamp(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

await main(process.argv.slice(2)).catch((err) => {
  // A mistyped option.
  if (String(err?.code).startsWith("ERR_PARSE_ARGS")) fail(err.message);
  throw err;
});
