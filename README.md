# Martian Explainer

A skill and UI that helps reviewing code changes (PRs, branches, diffs).

The agent explains a change from several *aspects* (high level, data, UI, architecture, ...), and a local web UI presents those explanations next to the diff. The list of aspects and the instructions for each of them live in a markdown file, so the content of the review is a prompt you can edit, not something hardcoded into the tool.

# Try it

A prototype, not a release. Needs Node 22+ and read access to this repository (Claude Code uses your git credentials; for HTTPS run `gh auth login && gh auth setup-git` once). In Claude Code:

```
/plugin marketplace add 11bit/mex#plugin
/plugin install mex@mex
```

Then, in any git project: `/mex uncommitted changes`, `/mex this branch`, `/mex PR 12`, `/mex last 3 commits`.

In Codex:

```
codex plugin marketplace add 11bit/mex --ref plugin
codex plugin add mex@mex
```

Then `$mex:mex uncommitted changes` and so on, and `$mex:customize`. The review server runs on localhost, which Codex's sandbox blocks, so Codex asks to run the `mex` commands outside of it; approve the `mex` prefix once for the session.

## Update

Claude Code (or `/plugin` → Marketplaces → mex → Update marketplace):

```
claude plugin marketplace update mex
claude plugin update mex@mex
```

Then restart the session or run `/reload-plugins`.

Codex:

```
codex plugin marketplace upgrade mex
codex plugin add mex@mex
```

Then restart the session.

## In a dev container

When the agent runs inside a container, Node 22+ and access to this repository are needed in the container, and the review server runs there too, so the browser on the host has to reach it:

- VS Code Dev Containers and Codespaces need nothing: the new port is forwarded automatically and the page opens on the host through `$BROWSER`. If the printed `localhost` URL does not open (VS Code picked another local port, or in Codespaces), use the forwarded address from the Ports panel.
- Other setups (plain `docker run`, the `devcontainer` CLI) do not forward ports by themselves. Make the server listen on all interfaces on a fixed port and publish that port, e.g. in `devcontainer.json`:

  ```json
  "containerEnv": { "MEX_HOST": "0.0.0.0", "MEX_PORT": "3719" },
  "appPort": [3719]
  ```

  then open `http://localhost:3719/` on the host. One server runs per reviewed target, so with a fixed port review one thing at a time. The server has no authentication: bind it to `0.0.0.0` only in a container whose port is published to your machine alone.

# Core principles
- Present changes from different aspects, each answering one question a reviewer would ask
- Everything the agent generates is plain markdown on disk: readable, editable, and reloadable without restarting anything
- Iterating on prompts and UI has to be cheap: change a file, rerun, look

# Workflow

1. In the project I work on, I run claude code and type `/mex uncommitted changes` (or `/mex this PR`, `/mex last 3 commits`, ...).
2. The skill collects the diff, starts a local server and opens the browser. The page shows the aspects as they get generated.
3. I read the review. I can ask about any piece of text or any line of code; questions go to the agent and answers come back into the same thread.
4. I press "Finish review" - the server closes and the terminal is free again. The comments are saved with the review.
5. The agent works on the comments. I run the same `/mex` again: this time it reviews only what changed since my review and how each comment was addressed, embedding my earlier comments next to the fixes. A picker in the top bar switches back to the earlier round and its discussion; the Code page can show the whole change; `/mex this branch full` reviews the whole change again as if it was made in one go.

# Aspects

An aspect is a question about the change plus the agent's answer to it. Aspects are defined in `aspects.md`:

- the text before the first `##` heading is the preamble - instructions common to all aspects (tone, length, what to avoid)
- each `##` heading is one aspect; the heading is the question shown in the UI, the body under it is extra instructions for that aspect (may be empty)
- order of headings is the order in the UI

The file ships with the skill (`skills/mex/aspects.md`), together with `aspects-followup.md` for follow-up rounds. A project can override them with its own `.mex/aspects.md` and `.mex/aspects-followup.md`: `/mex:customize` copies the built-in files there to start from. Edit it, then `/mex rerun` (or `/mex rerun <aspect>`) to see the result on the last review.

The initial aspects:

```
1. Explain on high level.
2. Explain data changes
3. Explain UI changes and how to see them.
4. Explain architecture and API changes.
5. Point out changes with a wide blast radius
6. Explain compromises and questionable decisions
7. Tell about assumptions and rules which force compromises
```

For every aspect the agent writes one markdown file with two parts:

- summary - 1-2 paragraphs, shown on the main page
- details - a broader explanation that reads as prose, with diffs of the related code embedded where they help

An aspect that has nothing to show for a change is written as its heading alone, and the UI leaves it out.

Diffs are not pasted into the text. The agent references them and the server renders them from the stored diff:

```
@diff src/api/users.ts:40-72
```

Line numbers refer to the new version of the file (the old one for deleted files); the range is optional. The server renders the hunks overlapping the range with the same diff component as the Code page, so line comments work the same way everywhere and each snippet links to its place in the full diff. Screenshots and videos work the same way: when the project lets the agent run it and capture the screen (a dev server plus a browser tool, Storybook, a simulator), the UI aspect shows the change with `![caption](media/name.png)`, the file saved next to the review. See MVP.md for the exact file format.

# UI

A navigation bar on top switches between three pages:

- Main - the list of aspects: the question followed by its summary. Each aspect is clickable and opens its details page.
- Code - GitHub-like diff of all the changes, with a collapsible file tree on the left. Files can be marked as viewed (the tree shows how many are left), and the keyboard moves through it: `j`/`k` from change to change, `n`/`p` file to file, `v` marks the file viewed and goes on to the next one, `c` comments on the current change, `?` lists the rest.

- Decisions - the technical decisions behind the change, from the decision log of the branch the round reviews (see "Breadcrumbs" below): the checked-out branch when the round reviews it (uncommitted changes, this branch, a head that is HEAD), the PR's head branch for a PR (`mex start --branch`), none otherwise. The link shows up only once that log has entries, so projects that do not log decisions see no trace of it. Each is a collapsed block with the question on top; expanding it shows the decision, why, the options not taken, the files it shaped (linked to the Code page when they are in the diff) and details such as an approved plan. A filter narrows the list to one source: the agent's own calls, discussed, asked, approved plans. The page updates as the agent logs more.

Aspect details page - the details part of the aspect rendered as prose with the referenced diffs inline. Back link to Main.

Comments - GitHub-like comment threads, available on any piece of text of an aspect (select text, comment) and on any line of a diff (on the Code page and in embedded snippets). A comment is forwarded to the agent, the answer appears in the thread, and the thread can continue.

# /mex skill

As an input the skill receives what has to be reviewed. Examples:
- this PR (using gh if available to get title and description, support only github for now)
- this branch
- 3 last commits
- uncommitted changes
- etc

The skill turns that into a git diff, stores it together with a copy of `aspects.md` in the review directory, starts the server and generates the aspects one by one (the UI picks each one up as soon as its file is written). Then it stays connected to the UI until the review is finished: it answers comments (see MVP.md, "Agent ↔ UI loop").

`/mex rerun [aspect]` regenerates all aspects (or one) for the same diff with the current `aspects.md`, without collecting the diff again.

`/mex:customize` copies the built-in prompts into the project as `.mex/aspects.md` and `.mex/aspects-followup.md`, which then override them for every run in that project. Existing files are left alone.

Running `/mex` again on something that was reviewed before (same uncommitted changes, branch or PR) starts a new round: only the changes since the previous round, explained by the follow-up prompt. `/mex <what> full` reviews the whole change, `/mex <what> fresh` forgets the earlier rounds.

# Breadcrumbs: the decisions behind a change

While an agent implements something it settles questions: some the user answers (in a planning session, in discussion, in AskUserQuestion), many it answers itself with a sensible default. A separate, alpha plugin, `mex-breadcrumbs` (`plugins/breadcrumbs`), logs them so the review can check the decisions, not only the code; the Decisions page shows them. Claude Code only for now, through the plugin's hooks (`plugins/breadcrumbs/hooks/hooks.json`, `src/core/hooks.ts`):

- AskUserQuestion answers and plans approved in plan mode are logged by a `PostToolUse` hook, with no help from the model.
- Answers given in conversation and the agent's own defaults only the agent knows about: a `SessionStart` hook tells it to log each one with `breadcrumbs log` as it goes.

It is opt-in per project: enable the plugin there, and nothing of it loads anywhere else.

```
/plugin install mex-breadcrumbs@mex --scope project   # .claude/settings.json: for everyone on the project
/plugin install mex-breadcrumbs@mex --scope local     # .claude/settings.local.json: only you
```

To try a local build, run `npm run build` (it bundles the plugin into `plugins/breadcrumbs/dist/breadcrumbs.js`, a single file with no dependencies) and start Claude Code in the test project with both plugins: `claude --plugin-dir <mex> --plugin-dir <mex>/plugins/breadcrumbs`. Without the second flag the hooks do not load at all, which is what every other project sees. Hooks and the bundle are read at session start: rebuild, then restart or `/reload-plugins`.

`breadcrumbs log` is a Bash command, so Claude Code asks before each one unless the permission mode lets Bash run. To skip the prompts, allow it in `~/.claude/settings.json` with the path the session context shows (the installed plugin's `bin/breadcrumbs`; it changes when the plugin is updated):

```json
{ "permissions": { "allow": ["Bash(/path/to/breadcrumbs/bin/breadcrumbs log:*)"] } }
```

The log is `.mex/breadcrumbs/<branch>.jsonl`, excluded from git like the reviews. The branch name is encoded one-to-one: `[A-Za-z0-9._-]` stays, any other byte becomes `%XX` (`feat/api` -> `feat%2Fapi.jsonl`). Nothing is logged on a detached HEAD, since no review could tie it to a branch. One JSON object per line; lines that are not valid entries are skipped when the log is read:

| field | |
|---|---|
| `id`, `time`, `head`, `session` | filled in by the plugin: a random id, when, HEAD at that moment, the Claude Code session (hook entries only) |
| `source` | `asked` (AskUserQuestion), `discussed` (the user decided in conversation), `default` (the agent decided), `plan` (approved plan) |
| `question` | the question, phrased to read on its own |
| `answer` | the decision, one line |
| `reason` | optional: the user's notes or the agent's reasoning |
| `alternatives` | optional: `[{"option", "note"}]`, the options not taken and why (for `asked`, the option descriptions) |
| `files` | optional: project-relative paths the decision shaped |
| `details` | optional markdown: the full plan, the description of the chosen option |

`breadcrumbs list` prints the current branch's log.

# Iterating on prompts and UI

The whole point of the second prototype is to make this loop fast:

- Prompts: edit `aspects.md` or `aspects-followup.md` (the built-in ones, or a project's own copies made by `/mex:customize`), run `/mex rerun` (or `/mex rerun <aspect>`), look at the result.
- Output: every aspect is a markdown file in the review directory. Edit it by hand and the browser updates - useful to check how something would look before touching the prompt.
- UI: the repo ships a fixture review (a saved real review directory), and the UI dev server runs against it with hot reload, no agent involved. Any real review directory can be copied into fixtures.
- Different projects: the plugin is loaded in place from the local checkout (`claude --plugin-dir`), so edits to the skill and `aspects.md` apply on the next `/mex` run in any project; UI and CLI changes need `npm run build` first. See MVP.md, "Setup".
