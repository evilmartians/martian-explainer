// The `mex` skill of every agent, written from one text: `mex.md` holds the
// instructions all of them share, with a `{{name}}` wherever an agent differs,
// and `VARIANTS` below holds what each agent has there. The SKILL.md files are
// generated and committed: after editing either, run `pnpm run build:skills`
// (a test fails when they are out of date).

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** What an agent's skill has in the places of `mex.md` where the agents differ. */
interface Variant {
  /** The generated file, from the root of the repository. */
  file: string;
  /** The `description` of the frontmatter: when the agent picks the skill. */
  description: string;
  /** More lines of frontmatter, each starting with a newline. */
  frontmatter: string;
  /** How the skill names the change to explain, after "Explain the change". */
  change: string;
  /** How the skill refers to what the user asked for. */
  request: string;
  /** Where the CLI is and how it is called. */
  cli: string;
  /** Sections between the introduction and step 1, each ending with an empty line. */
  setup: string;
  /** The CLI as it is written in commands. */
  mex: string;
  /** The value of `--agent`: whose session answers the comments. */
  agent: string;
  /** A note after the rules of writing the aspects. */
  "aspects-only": string;
  /** Goes after "Then loop". */
  "keep-turn": string;
  /** Ends the sentence that says `mex wait` prints one event. */
  "wait-timeout": string;
  /** The commands of the review and of customizing its prompts, as the user types them. */
  review: string;
  customize: string;
}

/** For an agent that may end its turn or cut a long command short while it waits. */
const patient = {
  "aspects-only": " These are review notes, not code: do not modify any other file of the project.",
  "keep-turn": ", without ending your turn",
  "wait-timeout": ". Give the command a timeout of at least 60 seconds; if your shell tool returns while it is still running, keep reading its output until the event arrives.",
};

const VARIANTS: Variant[] = [
  {
    file: "skills/mex/SKILL.md",
    description: "Martian Explainer - explain a code change by aspects in a local web UI. Use when the user runs /mex with what to review (uncommitted changes, this branch, a PR, last N commits) or /mex rerun.",
    frontmatter: [
      "",
      `argument-hint: "[what to review [full | fresh | diff-only] | rerun [aspect]]"`,
      "disable-model-invocation: true",
      "allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/exe/mex *), Bash(git diff *), Bash(git status *), Bash(git rev-parse *), Bash(git log *), Bash(git fetch *), Bash(gh pr *), Read(.mex/reviews/**), Edit(.mex/reviews/**)",
    ].join("\n"),
    change: "described by `$ARGUMENTS`",
    request: "`$ARGUMENTS`",
    cli: "The `mex` CLI is `${CLAUDE_PLUGIN_ROOT}/exe/mex`.",
    setup: "",
    mex: "${CLAUDE_PLUGIN_ROOT}/exe/mex",
    agent: "claude",
    "aspects-only": "",
    "keep-turn": "",
    "wait-timeout": ":",
    review: "/mex",
    customize: "/mex:customize",
  },
  {
    file: "codex/skills/mex/SKILL.md",
    description: "Martian Explainer - explain a code change by aspects in a local web UI. Use when the user invokes $mex:mex with what to review (uncommitted changes, this branch, a PR, last N commits) or `$mex:mex rerun`.",
    frontmatter: "",
    change: 'the user asked for (the text after `$mex:mex`, called "the request" below)',
    request: "the request",
    cli: "The `mex` CLI is `exe/mex` in the plugin root, three directories above this SKILL.md (`<this skill's directory>/../../../exe/mex`). Resolve it once with `realpath <this skill's directory>/../../../exe/mex` (the skill directory may be a symlink, so do not shorten the `..` by hand) and use that absolute path, written as `mex` below.",
    setup: `## Sandbox

\`mex serve\` runs a server on localhost and \`mex wait\`, \`mex answer\` and \`mex stop\` talk to it; the sandbox blocks both, as it blocks the network for \`git fetch\` and \`gh\`. Run every \`mex\` command outside the sandbox (request escalated permissions, with a justification like "mex talks to its local review server"), so the user can approve the \`mex\` prefix once for the whole review. Do not try them inside the sandbox first.

`,
    mex: "mex",
    agent: "codex",
    ...patient,
    review: "$mex:mex",
    customize: "$mex:customize",
  },
  {
    // The Agent Skill for the agents that have no plugin of their own. Of those the server has
    // an answering session for OpenCode alone (`AGENTS` in src/server/index.ts).
    file: "standalone/mex/SKILL.md",
    description: "Martian Explainer - explain a code change by aspects in a local web UI. Use when the user asks to review changes with Martian Explainer or mex (uncommitted changes, this branch, a PR, last N commits), to rerun a review or to customize its prompts.",
    frontmatter: "",
    change: 'the user asked for (what they asked to review, called "the request" below)',
    request: "the request",
    cli: "The `mex` CLI is `dist/cli.js` next to this SKILL.md, run with Node: `node \"<this skill's directory>/dist/cli.js\"`. Resolve the absolute path of the skill directory once and use that command, written as `mex` below.",
    setup: `If the request is to customize the prompts, run \`mex customize\`, report the paths it prints and stop.

The reviewer's comments are answered by a separate read-only session of your agent, which the \`mex\` server starts itself so that an answer is shown while it is being written. It can start one for OpenCode: that is \`--agent opencode\` in the commands below. If you are another agent, do not start the review: tell the user that Martian Explainer cannot answer comments through this agent yet (Claude Code and Codex have plugins of their own, see its README) and stop.

## Sandbox

\`mex serve\` runs a server on localhost and \`mex wait\`, \`mex answer\` and \`mex stop\` talk to it; a sandbox blocks both, as it blocks the network for \`git fetch\` and \`gh\`. If your commands run in a sandbox, run every \`mex\` command outside it (request escalated permissions, with a justification like "mex talks to its local review server"), so the user can approve the \`mex\` prefix once for the whole review. Do not try them inside the sandbox first.

`,
    mex: "mex",
    agent: "opencode",
    ...patient,
    review: "/mex",
    customize: "/mex:customize",
  },
];

/** Every generated SKILL.md, by its path from the root of the repository. */
export function skills(): Map<string, string> {
  const template = readFileSync(path.join(ROOT, "src/skills/mex.md"), "utf8");
  return new Map(
    VARIANTS.map((variant) => [
      variant.file,
      template.replace(/\{\{([a-z-]+)\}\}/g, (_, name: string) => {
        const value = (variant as unknown as Record<string, string | undefined>)[name];
        if (value === undefined) throw new Error(`src/skills/mex.md: nothing is defined for {{${name}}}`);
        return value;
      }),
    ]),
  );
}

export const skillPath = (file: string) => path.join(ROOT, file);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, text] of skills()) writeFileSync(skillPath(file), text);
}
