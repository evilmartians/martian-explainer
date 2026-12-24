# Martian Explainer

<img align="right" width="96" height="96" alt="Martian Explainer logo" src="src/ui/logo.svg">

> **Review agent decisions instead of code.**

A review tool for Claude Code, Codex, Pi, OpenCode, and Oh My Pi by [Evil Martians](https://evilmartians.com/) for reviewing agent decisions and high-level questions that are hard to control with a harness, like:

- Did the agent fix the **root cause** of the issue **or just the symptom**?
- Did some harness **rule cause more problems** than it solved in this particular task?
- What questions did the agent run into while implementing the feature in practice? What **decisions did it silently make** that may be risky?
- Where are the changes with a wide blast radius?
- What **compromises and questionable decisions** did the agent make?
- Review **data and API** changes separately.
- _Optionally_, it is just a nice UX for reading agent changes and finding **hidden side effects** the agent did not notice.

<img src="docs/ui.jpg" alt="Martian Explainer review UI: design and UI">

<img src="docs/compromises.jpg" alt="Martian Explainer review UI: compromises">

It is a professional tool for improving software quality on top of other agentic tooling, optimized to **save time** without sacrificing project understanding or feature delivery.

---

<img src="https://cdn.evilmartians.com/badges/logo-no-label.svg" alt="" width="22" height="16" /> Martian Explainer is built by <b><a href="https://evilmartians.com/">Evil Martians</a></b>, an American design and engineering consultancy for startups. Evil Martians do FDE for Decagon, help bolt.new scale, and run LLM benchmarks for the Rails Foundation.

---

## How to Use This Tool

_Right now, the tool supports only local development. We plan to fix this soon._

1. Generate changes using your agent.
2. Run `/mex` (Claude Code or OpenCode), `$mex:mex` (Codex), or `/skill:mex` (Pi and Oh My Pi) in the agent session _that wrote the code_.
3. The review opens automatically in your browser.
4. Review the agent’s decisions and doubts. Ask for changes.
5. Press `Finish review`. The agent will fix everything you found.
6. Run the review command again for a quick round to check that everything was fixed.
7. Optionally, review the code for hidden side effects by asking the agent to explain any line.
8. Create a PR.

<img src="docs/tasks.jpg" alt="Martian Explainer review UI: comments and tasks">

You can also use this tool to review other people’s PRs locally (for now).

## Motivation

You will like this tool if you agree that:

1. **AI is the most useful tool.** Human time and attention are incredibly valuable, so we optimize for using them wisely.
2. **Outcomes** over output.
3. **Better work** over easier work.
4. Without review, we just get the same output as everyone else.

See [the full manifesto](https://www.slopmanifesto.com/).

## Usage

### Install

Claude:

```sh
claude plugin install mex --marketplace evilmartians/martian-explainer
```

Codex:

```sh
codex plugin marketplace add evilmartians/martian-explainer --ref plugin
codex plugin add mex@mex
```

You can enable the `Decisions` tab by enabling the decision-collection skill. Install it only locally and it will cost a small amount of context.

```sh
claude plugin install mex-breadcrumbs@mex --scope local
```

Subagents started with the Agent tool log their decisions too, into the checkout they work in: with `isolation: "worktree"` that is the worktree's own `.mex/breadcrumbs/`, under the branch checked out there. Read-only agents (Explore, Plan and the like) are not asked to.

<img src="docs/decisions.jpg" alt="Martian Explainer review UI: decisions">

### Slices (experimental)

A change with separate parts (the backend and the frontend, a bug fix and a feature that came together) can be reviewed part by part. The agent names the parts when it starts the review, and each becomes a slice: a page about that part and its share of the diff. A thin ribbon under the top bar lists "Full" and the slices; picking one makes it the scope of the Review and Code tabs. What the slices leave out of the change is the slice "Other". Comments and "Viewed" marks are shared with the whole change, and an item of the ribbon gets a check once you have viewed all of its files.

The "+" (in the ribbon, or after the last tab while there are no slices) asks a question of your own, about the change or the code around it. The agent answers with a new slice: the answer first, then the explanation with the code, diagrams and tables, and, when the question is about a part of the change, that part as the slice's diff. A file name on the page opens that file beside the text. `MEX_EXPLAIN_MODEL` sets the model that writes the slices; by default it is the agent's own.

### Dev Containers

Dev Containers in VS Code just work. Other IDEs may need:

```json
  "containerEnv": { "MEX_HOST": "0.0.0.0", "MEX_PORT": "3719" },
  "appPort": [3719]
```

Mex answers only to `localhost`, IP addresses and the name given with `--host`, so that a website cannot pass as its page. If you open it under another name (a proxy, a forwarded port with a public address), list that name: `"MEX_ALLOWED_HOSTS": "mex.example.com"`, several separated by commas.

Each review has a server of its own, so with a fixed port one review is open at a time. The next one takes the port once the agent has the finished review; before that, `mex stop --review <name>` frees it.

### Update

Claude Code:

```
claude plugin update mex@mex
```

Codex:

```
codex plugin marketplace upgrade mex
codex plugin add mex@mex
```

If you use the breadcrumbs plugin, update it too:

```
claude plugin update mex-breadcrumbs@mex --scope local
```

Oh My Pi (OMP):

```sh
cd ~/.local/share/martian-explainer
git fetch --depth 1 origin plugin
git reset --keep FETCH_HEAD
```

Then start a new OMP session.

### Commands

In Codex, replace `/` with `$`.

Running `/mex` again on something that was reviewed before starts a new round: only the changes since the previous round, explained by the follow-up prompt.

- `/mex uncommitted changes`, `/mex this branch`, `/mex PR 12`, `/mex last 3 commits` (`[what]` below): review changes made by another session or agent.
- `/mex:customize` copies the built-in prompts into the project as `.mex/aspects.md` and `.mex/aspects-followup.md`, which then override them for every run in that project. Existing files are left alone.
- `/mex rerun [aspect]` regenerates all aspects (or one) for the same diff with the current `aspects.md`, without collecting the diff again.
- `/mex [what] full` reviews the whole change; `/mex [what] fresh` forgets the earlier rounds.
- `/mex [what] diff-only` skips the explanation, if you just want our diff tool.
- `/mex:grill <idea>` (experimental, Claude Code only) grills an idea before it is built: `<idea>` is the idea itself or where to read it (`/mex:grill XXX-123`, a link, a file). The agent finds the questions the idea leaves open and you answer them in the web UI. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#grill-the-open-questions-of-an-idea).

### Other agents

Pi, OpenCode, and Oh My Pi use mex as an [Agent Skill](https://agentskills.io/). Add `-g` to install it for all projects, or add the skill's directory to `.gitignore`.

```sh
npx skills add https://github.com/evilmartians/martian-explainer/tree/plugin/standalone/mex
```

- **Pi:** `/skill:mex [what]` reviews changes. `/skill:mex customize` copies the prompts into the project. Use Pi 1.10.0 or a compatible release with RPC `agent_settled` support.
- **OpenCode:** `/mex [what]` reviews changes. `/mex customize` copies the prompts into the project. Use a release that supports `opencode acp` and exposes the configured `mex-answer` mode.
- **Oh My Pi (OMP):** `/skill:mex [what]` reviews changes. `/skill:mex customize` copies the prompts into the project. The server runs `omp` over ACP with only `read`, `grep`, and `glob` enabled for comments and slices. Install the built skill for all projects and start a new OMP session:

  ```sh
  git clone --depth 1 --branch plugin https://github.com/evilmartians/martian-explainer.git ~/.local/share/martian-explainer
  mkdir -p ~/.omp/agent/skills
  ln -s ~/.local/share/martian-explainer/standalone/mex ~/.omp/agent/skills/
  ```

Keep the harness CLI on PATH so mex can start its read-only sessions. A review can be opened again from another harness: that one takes it over.

## License

[MIT](LICENSE)
