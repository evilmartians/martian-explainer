import path from "node:path";
import { parseArgs } from "node:util";
import { IDEA_FILE, grillTarget, type GrillStart } from "../hosts/local/store/grill.ts";
import { grillStatus, parseQuestion, type NewGrillQuestion } from "../core/grill/questions.ts";
import type { OpenedBy, StartGrillRequest, Started } from "../server/index.ts";
import type { ServerInfo } from "../server/serverInfo.ts";
import { ask } from "./server.ts";

/** The commands of a grill (`/mex:grill`, experimental), for `mex` with no arguments. */
export const GRILL_USAGE = `Grill (experimental): the open questions about an idea, answered before it is built
  mex grill "<subject>" [--name <name>] [--fresh] [--serve [--agent <name|auto>] [--no-open]] < idea
                                            start the grill of an idea (its text, markdown, on stdin), or open the
                                            saved one of that name with its questions and answers (--fresh: start over);
                                            --name: what it is kept under, e.g. a task id (default: the subject)
  mex question < text                       add an open question to the grill: \`# <the question>\` on the first
                                            line, then what is to be decided, the options and a recommendation
`;

/** What the commands need of the CLI they are part of (index.ts). */
export interface Cli {
  readStdin: () => Promise<string>;
  fail: (message: string) => never;
  /** Asks the server for a route of a review; throws with the reason when it says no. */
  send: <T>(review: string | undefined, route: string, body?: unknown) => Promise<T>;
  /** The server of the grill of this name, started when it is not running. */
  reviewServer: (name: string) => Promise<ServerInfo>;
  /** What the server is told of who opens the grill. */
  openedBy: (agent: string | undefined) => OpenedBy;
  /** Prints where the page is, after `label`, and opens it. */
  show: (server: ServerInfo, dir: string, open: boolean, label?: string) => void;
  /** The value of `--agent` checked, with `auto` resolved to the agent that runs the command. */
  agentOption: (command: string, value: string | undefined) => string | undefined;
}

/** Runs `mex grill` or `mex question`; null for any other command. */
export function grillCommand(command: string | undefined, args: string[], cli: Cli): Promise<void> | null {
  if (command === "grill") return grill(args, cli);
  if (command === "question") return question(args, cli);
  return null;
}

/** Starts or reopens a grill (see hosts/local/store/grill.ts) and, with `--serve`, opens its page. */
async function grill(args: string[], cli: Cli) {
  const { values, positionals } = parseArgs({
    args,
    allowNegative: true, // --no-open
    options: {
      name: { type: "string" },
      fresh: { type: "boolean", default: false },
      serve: { type: "boolean", default: false },
      agent: { type: "string" },
      open: { type: "boolean", default: true },
    },
    allowPositionals: true,
  });
  const subject = positionals.join(" ").trim();
  if (!subject) cli.fail("mex grill: the subject (the idea in a line) is required");
  const agent = cli.agentOption("grill", values.agent);
  if (!values.serve && (values.agent || !values.open)) cli.fail("mex grill: --agent and --no-open go with --serve");
  const request: StartGrillRequest = { subject, name: values.name, idea: await cli.readStdin(), fresh: values.fresh, openedBy: values.serve ? cli.openedBy(agent) : undefined };
  const server = await cli.reviewServer(grillTarget(request));
  const result = await ask<Started<GrillStart>>(server, "/api/grills", request).catch((err) => cli.fail(`mex grill: ${err.message}`));
  // What every later command takes as `--review`: a grill is not the project's current target, a review may be open next to it.
  console.log(`Grill directory: ${result.targetDir}`);
  if (result.reopened) {
    console.log(`Reopened: this idea was grilled before. Its saved idea (${path.join(result.dir, IDEA_FILE)}) and questions are kept; the idea on stdin was not used.`);
    console.log(result.questions.length > 0 ? "Its questions, which are not to be asked again:" : "It has no questions yet.");
    for (const t of result.questions) console.log(`  ${t.id}. [${grillStatus(t)}] ${t.anchor.title}${t.grill.answer ? ` -> ${t.grill.answer}` : ""}`);
  } else {
    console.log("New: no questions yet. Add each with `mex question`.");
  }
  if (!values.serve) return;
  cli.show(server, result.targetDir, values.open, "Grill UI: ");
}

/** Adds an open question to the running grill, from stdin (see `parseQuestion`). */
async function question(args: string[], cli: Cli) {
  const { values } = parseArgs({ args, options: { review: { type: "string" } } });
  let parsed: NewGrillQuestion;
  try {
    parsed = parseQuestion(await cli.readStdin());
  } catch (err) {
    cli.fail(`mex question: not added, ${(err as Error).message}`);
  }
  const { id } = await cli.send<{ id: number }>(values.review, "/grill/questions", { ...parsed, by: "agent" }).catch((err) => cli.fail(`mex question: ${err.message}`));
  console.log(`mex: added question ${id}`);
}
