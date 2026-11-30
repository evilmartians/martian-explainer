# Martian Explicator

A skill and UI that helps reviewing code changes (PRs, branches, diffs).

The agent explains a change from several *aspects* (high level, data, UI, architecture, ...), and a local web UI presents those explanations next to the diff. The list of aspects and the instructions for each of them live in a markdown file, so the content of the review is a prompt you can edit, not something hardcoded into the tool.

# Try it

A prototype, not a release. Needs Node 22+ and read access to this repository (Claude Code uses your git credentials; for HTTPS run `gh auth login && gh auth setup-git` once). In Claude Code:

```
/plugin marketplace add evilmartians/martian-explicator
/plugin install mex@mex
```

Or in one step, in Claude Code 2.1.275 or later (from the shell, `claude plugin install` with the same arguments, 2.1.292 or later):

```
/plugin install mex --marketplace evilmartians/martian-explicator
```

Then, in any git project: `/mex uncommitted changes`, `/mex this branch`, `/mex PR 12`, `/mex last 3 commits`.

In Codex:

```
codex plugin marketplace add evilmartians/martian-explicator --ref plugin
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

If you added the marketplace as `evilmartians/martian-explicator#plugin`, it no longer updates: the catalog moved to `main`. Remove it, which also uninstalls its plugins, then add and install again:

```
claude plugin marketplace remove mex
claude plugin marketplace add evilmartians/martian-explicator
claude plugin install mex@mex
```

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
2. The skill collects the diff, starts a local server and opens the browser. The code diff is there at once; the aspects appear as they get generated, with a counter of how many are ready.
3. I read the review. I can ask about any piece of text or any line of code; questions go to the agent and answers come back into the same thread.
4. I press "Finish review" and leave a final note for the agent; it is drafted from the changes I asked for in the threads. The server closes and the terminal is free again. The comments are saved with the review.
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
7. Which decision could we revisit to make this change much simpler?
```

For every aspect the agent writes one markdown file with two parts:

- summary - 1-2 paragraphs, shown on the main page
- details - a broader explanation that reads as prose, with diffs of the related code embedded where they help

A `---` line separates the two. The agent saves every aspect through `mex aspect`, which refuses text that breaks this format and tells the agent what to fix, so a forgotten separator never spills the details onto the main page. An aspect that has nothing to show for a change is written as its heading alone, and the UI leaves it out.

Diffs are not pasted into the text. The agent references them and the server renders them from the stored diff:

```
@diff src/api/users.ts:40-72
```

Line numbers refer to the new version of the file (the old one for deleted files); the range is optional. The server renders the hunks overlapping the range with the same diff component as the Code page, so line comments work the same way everywhere and each snippet links to its place in the full diff. A hunk read there can be ticked as "Viewed": its changed lines are then marked on the Code page too, so they are not read twice, and a file with every hunk ticked counts as viewed. Screenshots and videos work the same way: when the project lets the agent run it and capture the screen (a dev server plus a browser tool, Storybook, a simulator), the UI aspect shows the change with `![caption](media/name.png)`, the file saved next to the review. See MVP.md for the exact file format.

# UI

A navigation bar on top switches between three pages:

- Main - the list of aspects: the question followed by its summary. Each aspect is clickable and opens its details page.
- Code - GitHub-like diff of all the changes, with a collapsible file tree on the left. Files can be marked as viewed (the tree shows how many are left), and the keyboard moves through it: `j`/`k` from change to change, `n`/`p` file to file, `v` marks the file viewed and goes on to the next one, `c` comments on the current change, `?` lists the rest.

- Decisions (alpha, Claude Code only) - the technical decisions behind the change, logged on the reviewed branch (see "Breadcrumbs" below). The link shows up only once there are some, so projects that do not log decisions see no trace of it. Each is a collapsed block with the question on top; expanding it shows the decision, why, the options not taken, the files it shaped (linked to the Code page when they are in the diff) and details such as an approved plan. A filter narrows the list to one source: the agent's own calls, discussed, asked, approved plans. A decision can be discussed like the rest of the review: select any piece of it, or expand it and press "Discuss" for the decision as a whole. The page updates as the agent logs more.

Aspect details page - the details part of the aspect rendered as prose with the referenced diffs inline. Back link to Main.

Comments - GitHub-like comment threads, available on any piece of text of an aspect (select text, comment), on any line of a diff (on the Code page and in embedded snippets) and on the logged decisions. A comment is answered by a separate read-only session of the agent that the server runs, so the answer appears in the thread as it is written, and the thread can continue. If that session cannot run, the agent in the terminal answers instead.

# /mex skill

As an input the skill receives what has to be reviewed. Examples:
- this PR (using gh if available to get title and description, support only github for now)
- this branch
- 3 last commits
- uncommitted changes
- etc

The skill turns that into a git diff, stores it together with a copy of `aspects.md` in the review directory, starts the server and generates the aspects one by one (the UI picks each one up as soon as it is saved). Then it stays connected to the UI until the review is finished: it answers comments (see MVP.md, "Agent ↔ UI loop").

`/mex rerun [aspect]` regenerates all aspects (or one) for the same diff with the current `aspects.md`, without collecting the diff again.

`/mex:customize` copies the built-in prompts into the project as `.mex/aspects.md` and `.mex/aspects-followup.md`, which then override them for every run in that project. Existing files are left alone.

Running `/mex` again on something that was reviewed before (same uncommitted changes, branch or PR) starts a new round: only the changes since the previous round, explained by the follow-up prompt. `/mex <what> full` reviews the whole change, `/mex <what> fresh` forgets the earlier rounds.

`/mex <what> diff-only` skips the explanation: no aspects are written, the browser opens on the code diff at once, and questions left on it are answered as in any review. Running `/mex <what>` afterwards writes the aspects for the same round.

# Breadcrumbs: the decisions behind a change

> [!WARNING]
> Install mex-breadcrumbs only per project (`--scope project` or `--scope local`). Installed for your user, it runs in every project and every Claude Code session: it adds instructions to each session and writes logs into every repository, which is untested.

Alpha, Claude Code only. While an agent implements something it settles questions: some the user answers (in a planning session, in discussion, by picking an option), many it answers itself with a sensible default. A separate plugin, `mex-breadcrumbs`, logs them so the review can check the decisions, not only the code; the Decisions page shows them. Enable it in the project:

```
/plugin install mex-breadcrumbs@mex --scope project   # for everyone on the project
/plugin install mex-breadcrumbs@mex --scope local     # only you
```

The agent logs the decisions only it knows about with a shell command, so Claude Code may ask for permission each time.

# Iterating on prompts and UI

The whole point of the second prototype is to make this loop fast:

- Prompts: edit `aspects.md` or `aspects-followup.md` (the built-in ones, or a project's own copies made by `/mex:customize`), run `/mex rerun` (or `/mex rerun <aspect>`), look at the result.
- Output: every aspect is a markdown file in the review directory. Edit it by hand and the browser updates - useful to check how something would look before touching the prompt. A file that breaks the format is shown with what is wrong with it instead of its summary.
- UI: the repo ships a fixture review (a saved real review directory), and the UI dev server runs against it with hot reload, no agent involved. Any real review directory can be copied into fixtures.
- Different projects: the plugin is loaded in place from the local checkout (`claude --plugin-dir`), so edits to the skill and `aspects.md` apply on the next `/mex` run in any project; UI and CLI changes need `pnpm run build` first. See MVP.md, "Setup".
- Breadcrumbs plugin: `pnpm run build` also bundles it into `plugins/breadcrumbs/dist/breadcrumbs.js`; load it next to mex with `claude --plugin-dir <mex> --plugin-dir <mex>/plugins/breadcrumbs`. Hooks and the bundle are read at session start: rebuild, then restart or `/reload-plugins`.

# License

[MIT](LICENSE)
