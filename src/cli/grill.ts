import path from "node:path";
import { parseArgs } from "node:util";
import { IDEA_FILE, grillDir, startGrill } from "../core/grill/start.ts";
import { targetKind } from "../core/review.ts";
import { grillStatus, parseQuestion, type NewGrillQuestion } from "../core/grill/questions.ts";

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
  /** The running server of the current target, or of `--review`. */
  requireServer: (review: string | undefined) => Promise<{ url: string }>;
  /** The running server of a target directory, if there is one. */
  runningServer: (reviewDir: string) => Promise<{ url: string } | null>;
  /** `mex serve` with these arguments. */
  serve: (args: string[]) => Promise<void>;
  /** The value of `--agent` checked, with `auto` resolved to the agent that runs the command. */
  agentOption: (command: string, value: string | undefined) => string | undefined;
}

/** Runs `mex grill` or `mex question`; null for any other command. */
export function grillCommand(command: string | undefined, args: string[], cli: Cli): Promise<void> | null {
  if (command === "grill") return grill(args, cli);
  if (command === "question") return question(args, cli);
  return null;
}

/** Starts or reopens a grill (see core/grill/start.ts) and, with `--serve`, opens its page. */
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
  // A server still running on the grill would write its questions over the new ones at the next click in its page.
  const saved = grillDir({ projectDir: process.cwd(), subject, name: values.name });
  if (targetKind(saved) === "review") cli.fail(`mex grill: ${saved} is a review, not a grill`);
  if (values.fresh && (await cli.runningServer(saved))) cli.fail(`mex grill: this grill is open in a running server. Stop it first (\`mex stop --review ${saved}\`), then start over.`);
  const result = await startGrill({ projectDir: process.cwd(), subject, name: values.name, idea: await cli.readStdin(), fresh: values.fresh }).catch((err) =>
    cli.fail(`mex grill: ${err.message}`),
  );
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
  // The URL comes last, so it is the line the agent reports to the user.
  process.stdout.write("Grill UI: ");
  await cli.serve(["--review", result.targetDir, ...(agent ? ["--agent", agent] : []), ...(values.open ? [] : ["--no-open"])]);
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
  const info = await cli.requireServer(values.review);
  const res = await fetch(`${info.url}api/grill/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...parsed, by: "agent" }),
  });
  if (!res.ok) cli.fail(`mex question: ${(await res.json()).error ?? res.status}`);
  console.log(`mex: added question ${(await res.json()).id}`);
}
