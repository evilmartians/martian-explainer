This is the scope of the second prototype of the skill and UI server. Target is a workable prototype that is cheap to iterate on: prompts, generated content and UI are all plain files that can be changed and rerun independently.

/mex skill is distributed as a claude code plugin but the core has to stay agent agnostic for future repackage for other types of agents. The agent-specific part is only the skill text; everything else is the `mex` CLI, files on disk and the server.

UI server stack is
- NodeJS for server
- SolidJS with Vite on client (it is prebuilt so clients don't have to build it themselves)

UI server lifecycle:
- opens on random free port
- opens browser automatically; the skill starts it once the first aspect is written, so the page never opens empty
- shows "Review is in progress…" below the written aspects while some aspects declared in `aspects.md` are still missing and the agent has not entered the `mex wait` loop yet
- watches the review directory and pushes changes to the open pages (no manual refresh)
- autoclose after 30mins if it is not used and page is not opened in any browser
- can be closed by the skill when it decides that review is finished

Who produces the content:
- Agent (claude/codex/etc) reads the diff and writes one markdown file per aspect, following `aspects.md`. The server renders those files together with the stored diff. No structured JSON from the agent, no classification step.
- For the UI aspect the agent also captures screenshots or short videos into `media/`, when the project gives it a way to (a dev server plus a browser tool, Storybook, a simulator, a screenshot script). mex itself does not capture anything: what can be run differs per project, so it is the agent's job, steered by `aspects.md`

Review directory:
- `.mex/review/` inside the reviewed project; the skill adds `.mex/review/` to `.git/info/exclude` so it never shows up in the project's own diff
- `review.json` - `{subject, createdAt}`; `subject` is the human description of what is reviewed ("uncommitted changes", "PR #12: ...")
- `server.json` - `{port, pid, url}` of the running server, written by `mex serve`, removed on stop
- `diff.patch` - the raw unified diff
- `aspects.md` - copy of the prompt file used for this run, so the output can always be traced to the prompt that produced it
- `aspects/NN-slug.md` - one file per aspect, `NN` gives the order; the UI lists whatever files exist, so aspects appear as they get written
- `media/` - screenshots and videos the agent captured for the aspects; served at `/api/media/<name>`. Emptied by a fresh `mex start` and by `--reuse --clear`, kept by `--reuse`

Prompt file `aspects.md`:
- lives in the plugin (`skills/mex/aspects.md`); a project can override it with its own `.mex/aspects.md`
- preamble before the first `##` - instructions shared by all aspects
- each `##` is an aspect: heading = the question, body = aspect-specific instructions
- output format rules (summary/details split, `@diff` syntax) are also part of the preamble so the whole prompt is in one file

Aspect file format:
```
# Explain data changes

Summary paragraphs. 1-2 paragraphs, this is what the main page shows.

---

Details. Prose with embedded diffs:

@diff db/migrations/20240501_add_status.sql

More prose...

@diff src/models/order.ts:12-40
```
- the `#` heading is the question (same as in `aspects.md`)
- text before the first `---` is the summary, after it the details
- `![caption](media/<name>)` embeds a file from `media/`: images (`.png`, `.jpg`, `.gif`, `.webp`, `.svg`) as `<img>` linking to the full-size file, `.mp4`/`.webm`/`.mov` as a `<video>` player. Other image URLs are left as they are
- headings get ids made of their text (lowercase, runs of non-letters/digits replaced by `-`, repeats suffixed `-2`, `-3`...), and links to `#id` are rewritten to `/aspects/<aspect>#id`, so a summary item can link to its section of the details from the main page as well
- `@diff <path>[:<from>-<to>]` on its own line is replaced by the hunks of that file overlapping the range, trimmed to the range plus 2 lines of context (the whole file diff if no range). Line numbers are of the new version of the file (old version for deleted files). Unknown path or no overlapping hunk renders a visible placeholder instead of failing

Diff viewer (Code page and embedded snippets share it):
- collapse diffs for lock files, binaries
- unified plus split toggle (`/code?mode=split`), with Shiki highlighting
- GitHub-style expand (up/down by 20 lines, all) around hunks on the Code page and around embedded snippets; a snippet expands into the rest of the file's diff. Unchanged lines come from the working tree or HEAD, used only if they match the diff; otherwise expanding stops at the hunk edges
- embedded snippets show only the referenced hunks and link to the same place on the Code page
- comment thread can be started on any line

Comments:
- github-like threads; anchored either to a line of the diff or to a selected piece of aspect text
- a new comment or a reply in a thread is forwarded to the agent, the answer is appended to the thread
- ephemeral: live only in the server session, not written to the review directory

Agent ↔ UI loop (agent-agnostic, CLI-based):
- `git diff ... | mex start "<subject>"` - creates the review directory from stdin, copies `aspects.md` into it, prints the list of aspects to generate (the agent decides the git/gh command; the CLI only calls git to locate `info/exclude`). `mex start --reuse` keeps `diff.patch` and the subject, refreshes `aspects.md` and keeps generated aspects for overwrite (dropping files the prompt no longer defines); `--reuse --clear` removes them. `/mex rerun <aspect>` uses the former, `/mex rerun` the latter
- agent writes `aspects/NN-slug.md` files one by one; right after the first one it runs `mex serve`, which starts the server in the background and opens the browser
- after the last aspect the agent runs `mex wait` in a loop
- `mex wait` blocks until the UI emits an event and prints it as JSON to stdout:
  - `{type: "comment", id, anchor, text, history}` where `id` is the thread, `anchor` is `{kind: "line", file, side, line}` or `{kind: "text", aspect, quote}` and `history` the earlier messages of the thread - agent answers with `mex answer <id> "<text>"` (or text on stdin), then calls `mex wait` again
  - `{type: "finished"}` - loop ends, agent runs `mex stop`
- `mex wait` returns periodically with `{type: "timeout"}` so it fits shell command time limits; agent just calls it again
- while the review is open the terminal is busy: user talks to the agent through the UI until "Finish review" is pressed
- the server remembers when `mex wait` was last called; the UI shows "agent connected" / "agent away" from that, and a thread waiting for an answer says so

Skill commands:
- `/mex <what to review>` - full run
- `/mex rerun` - regenerate all aspects for the stored diff with the current `aspects.md`
- `/mex rerun <aspect>` - regenerate one aspect (matched by its number or a part of the question)
- `/mex:customize` - `mex customize` copies the built-in `aspects.md` to the project's `.mex/aspects.md` (refuses to overwrite an existing one), so the prompt can be edited per project and tried with `/mex rerun`

Setup (the plugin is loaded in place from the checkout, so edits apply on the next run):
- `npm install && npm run build` in the checkout (`dist/` is not committed; the server needs `node_modules` anyway)
- `claude --plugin-dir /path/to/mex` in the project to review, then `/mex uncommitted changes`
- after changing the UI or the CLI: `npm run build` again; changing `SKILL.md` or `aspects.md` needs nothing

Sharing for trying out (see README.md, "Try it"):
- `.github/workflows/plugin.yml` runs on every push to `main`: typecheck, tests, build, then publishes the built plugin (with production `node_modules`) as a single force-pushed commit to the `plugin` branch
- the `plugin` branch is also the marketplace: `.claude-plugin/marketplace.json` lists the plugin at `./`, users add it with `/plugin marketplace add 11bit/mex#plugin`
- each build stamps `plugin.json` version as `<version>-<commit>`, because installed copies are refreshed only when the version changes

Dev loop without an agent:
- `fixtures/<name>/` - saved review directories (a real `diff.patch` plus the generated aspects)
- `npm run dev` - serves `fixtures/sample` with the Vite dev server (hot reload) on top of a `mex serve` process on port 3719
- `mex serve --review <dir> --no-open` serves any review directory with the built UI
- `npm test` - unit tests for the diff parser, `@diff` resolution and the aspect file format
- a real `.mex/review/` from any project can be copied into `fixtures/` to become a test case

Design:
- neutral GitHub-like look
- light theme only (no dark mode for now)
- no branding

Not in this prototype (was in prototype 1 or came up while scoping):
- change requests accumulated during the review and handed to the agent at the end
- change classification (bugfix / feature / refactoring) picking different aspect sets - if needed later it is just several `aspects.md` files
