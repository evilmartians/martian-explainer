# Martian Explainer

> **Do agent decisions review instead of code review.**

Claude/Codex plugin made by [Evil Martians](https://evilmartians.com/) to review agent decisions and high-level questions (which hard to control by harness) like:

- Did agent fix **true source** of the issue **or just fix symptom**?
- Did some harness’s **rule create more problems** that helps in exactly this task?
- What questions agent found during implementing feature on the practice? What **decisions did he silently took**, which may be risky?
- Where are changes with a wide blast radius?
- What **compromises and questionable decisions** did agent do?
- Review **data and API** changes separately.
- _Optionally_ it is just nice UX to read agent changes to try to find some **hidden side-effects** which agent do not realize.

<img src="docs/decisions.jpg" alt="Martian Explainer review UI: decisions">

<img src="docs/ui.jpg" alt="Martian Explainer review UI: design and UI">

<img src="docs/compromises.jpg" alt="Martian Explainer review UI: compromises">

It is professional tool to increase quality of software after other agentic tooling but optimized to **save time** and not sacrifices in project understating and feature delivery.

---

<img src="https://cdn.evilmartians.com/badges/logo-no-label.svg" alt="" width="22" height="16" />  PostCSS is built by <b><a href="https://evilmartians.com/">Evil Martians</a></b>, an American design and engineering consultancy for startups. Evil Martians do FDE for Decagon, help bolt.new scale, and run LLM benchmarks for the Rails Foundation.

---

## How Use This Tool

_Right now the tool support only on-machine development. We are planning to fix it soon._

1. Generate changes using Codex or Claude.
2. Run `/mex` or `$mex:mex` in the agent session _which wrote the code_.
3. Open `http://localhost:3719/` in your browser.
4. Review agent decisions, and doubts. Ask for changes.
5. Press `Finish review`. Agent will fix everything which you found.
6. Run `/mex` again for next quick review round that everything was fixed.
7. Optionally you can review code for hidden side-effects asking agent on any line for its explanations.
8. Create PR.

<img src="docs/tasks.jpg" alt="Martian Explainer review UI: comments and tasks">

You can also use this tool to review others PR locally (for now).

## Motivation

You will like using this tool if you agree with:

1. **AI is the most useful tool.** Human time and attention is incredibly valuable, so we optimize for using it wisely.
2. **Outcomes** over output.
3. **Better work** over easier work.
4. Without review we just get the same output as everyone else.

See [the full manifesto](https://www.slopmanifesto.com/).

## Usage

### Install

Claude:

```sh
/plugin install mex --marketplace evilmartians/martian-explainer
```

Codex:

```sh
codex plugin marketplace add evilmartians/martian-explainer --ref plugin
codex plugin add mex@mex
```

To collect decisions in Claude run:

```sh
/plugin install mex-breadcrumbs@mex
```

### Dev Containers

Dev Containers in VS Code just works. Other IDEs may need:

```json
  "containerEnv": { "MEX_HOST": "0.0.0.0", "MEX_PORT": "3719" },
  "appPort": [3719]
```

### Update

Claude Code:

```
claude plugin marketplace update mex
claude plugin update mex@mex
```

Codex:

```
codex plugin marketplace upgrade mex
codex plugin add mex@mex
```

Then restart the session.

### Commands

Replace `/` to `$` in Codex.

Running `/mex` again on something that was reviewed before starts a new round: only the changes since the previous round, explained by the follow-up prompt.

- `/mex uncommitted changes`, `/mex this branch`, `/mex PR 12`, `/mex last 3 commits` (`[what]` later): review different changes made by other session/agent.
- `/mex:customize` copies the built-in prompts into the project as `.mex/aspects.md` and `.mex/aspects-followup.md`, which then override them for every run in that project. Existing files are left alone.
- `/mex rerun [aspect]` regenerates all aspects (or one) for the same diff with the current `aspects.md`, without collecting the diff again.
- `/mex [what] full` reviews the whole change, `/mex <what> fresh` forgets the earlier rounds.
- `/mex [what] diff-only`: skips the explanation, just if you like our diff tool.

# License

[MIT](LICENSE)
