This is the scope of the second prototype of the skill and UI server. Target is a workable prototype that is cheap to iterate on: prompts, generated content and UI are all plain files that can be changed and rerun independently.

/mex skill is distributed as a claude code plugin but the core has to stay agent agnostic for future repackage for other types of agents. The agent-specific part is only the skill text; everything else is the `mex` CLI, files on disk and the server.

UI server stack is
- NodeJS for server
- SolidJS with Vite on client (it is prebuilt so clients don't have to build it themselves)

UI server lifecycle:
- opens on random free port
- opens browser automatically; the skill starts it right after `mex start`, before any aspect is written, so the code diff can be read while the aspects are generated
- while some aspects declared in `aspects.md` are still missing and the agent has not entered the `mex wait` loop yet: a spinner with a written/declared counter (`2/6`) next to "Review" in the top bar on every page, the same counter in the browser tab's title ("[2/6] martian explainer"), and below the written aspects on the main page a message saying how many are still being written
- watches the review directory and pushes changes to the open pages (no manual refresh)
- autoclose after 30mins if it is not used and page is not opened in any browser
- can be closed by the skill when it decides that review is finished

Who produces the content:
- Agent (claude/codex/etc) reads the diff and writes one markdown file per aspect, following `aspects.md`. The server renders those files together with the stored diff. No structured JSON from the agent, no classification step.
- For the UI aspect the agent also captures screenshots or short videos into `media/`, when the project gives it a way to (a dev server plus a browser tool, Storybook, a simulator, a screenshot script). mex itself does not capture anything: what can be run differs per project, so it is the agent's job, steered by `aspects.md`

Review directory:
- `.mex/reviews/<target>/` inside the reviewed project; the skill adds `.mex/reviews/` to `.git/info/exclude` so it never shows up in the project's own diff. A target is a stable name for what is reviewed (`uncommitted`, `branch-<name>`, `pr-12`); `.mex/reviews/current` names the one the other `mex` commands work on
- `../server.json` - next to the reviews, one for the project: `{port, host, pid, url, build}` of its server. Kept when the server stops (with `stopped: true`), so the next one takes the same port; `../server.lock` is held while one is started or replaced, `../server.log` has its errors
- `state.json` - what the server has to remember of the review when it is started again: the agent and its process, the models, whether the review is finished and the agent has taken it, the questions waiting for a slice
- a target whose `review.json` has `grill: true` is a grill (`/mex:grill`, experimental), not a review; it is kept under `grill-<name>`: one round with `idea.md` and no diff, threads with the anchor `{kind: "grill", title}`, the commands `mex grill` and `mex question`, and a `{type: "more"}` event of `mex wait`. See "Grill" in docs/ARCHITECTURE.md
- one directory per round, `NN/`:
  - `review.json` - `{subject, createdAt, kind, since?, base?, head?, rebased?, baseMoved?}`; `subject` is the human description of what is reviewed ("uncommitted changes", "PR #12: ..."), `kind` is `full` or `incremental`
  - `diff.patch` - the raw unified diff this round reviews
  - `full.patch`, `previous.md` - incremental rounds only, see "Rounds"
  - `aspects.md` - copy of the prompt file used for this round, so the output can always be traced to the prompt that produced it
  - `aspects/NN-slug.md` - one file per aspect, `NN` gives the order; the UI lists whatever files exist, so aspects appear as they get written
  - `slices/sNN-slug.md` - the slices of the round, and `slices.json` - the ones the agent named, see "Slices"
  - `media/` - screenshots and videos the agent captured for the aspects; served at `/api/reviews/<review>/media/<round>/<name>`. Emptied by `--reuse --clear`, kept by `--reuse`
  - `blobs/<id>` - optional: the content of the diff's images, named by the blob ids of its `index` lines; without it they are read from the project's git objects (the fixtures have no project)
  - `threads.json` - the comment threads of the round
  - `viewed.json` - the files marked as viewed on the Code page, as `<path>@<hash of its hunks>` (the file's `key` in `/api/review`) so a file whose diff changed is unviewed again, and under `lines` the changed lines marked as viewed, by the same file key (`old:<n>` for a removed line, `new:<n>` for an added one). On disk because every server gets a new port, and browser storage is per origin

Rounds (iterative work: the agent changes the code after a review, the reviewer runs `/mex` again):
- `mex start` takes `--target`, `--base` and `--head` (a revision, or `WORKTREE` for uncommitted changes) and gets the diff from git itself: `merge-base(base, head)..head`. `head` is snapshotted (for the working tree: a commit made through a throwaway index, so untracked files that are not ignored are in it and the real index and the stash list stay untouched; `.mex/reviews/` directories and untracked nested repositories are left out) and pinned as `refs/mex/<target>/<NN>`, so the next round can diff against exactly what this one saw
- the first round of a target is `full`. When the target was reviewed before and has changed, the round is `incremental`: `diff.patch` is `prev.head..head`, `full.patch` the whole change, `previous.md` the previous round's threads and aspect summaries (and where its slices are, if it has any) for the agent, and the prompt is `aspects-followup.md` (how the comments were addressed, what else changed, what needs another look)
- nothing changed since the latest round (same whole diff): no new round, `mex start` says `Unchanged` and the agent reopens it with `mex serve`
- `--full` makes a full round even when it could be incremental; `--fresh` forgets the target's rounds and refs
- `--diff-only` makes a round without aspects (`diffOnly` in `review.json`, no `aspects.md`): the reviewer reads the diff and asks questions on it. `mex serve` opens such a round on its Code page; in the UI its Review tab is disabled, and the main page only says so and links to the code. It is a round like any other otherwise: incremental after an earlier round, and the base of the next one. When aspects are asked for it after all (the same `mex start` without the flag while nothing has changed, or `--reuse`), it gets the prompt and becomes a normal round, keeping its comments
- the base moved since the previous round (a rebase, a merge of the base branch): `prev.head..head` would also hold everything the base gained, so the incremental diff starts from `prev.head` carried over to the new base instead, a tree that is never checked out. It is built the way the change got onto the new base. Rebased (`prev.head` is no longer in the history of `head`): the commits of `prev.base..prev.head` that the new base neither contains nor has a copy of are replayed onto it one by one, as `git rebase --onto` does. The base merged in, or a replay that conflicts or meets a merge commit: one merge, `git merge-tree --merge-base=prev.base prev.head base` (from git's own merge base of the two instead, when the base moved forward and took commits of the change with it). The new base is ahead of `prev.base` and lies inside the history of `prev.head` (`last N commits` after a new commit): `prev.head` as it is. A pure rebase is then `Unchanged`. A file that conflicted on the way has the conflict markers on the removed side of its diff, so the diff shows how the conflict was resolved; `review.json` lists such files in `rebased.conflicts` and the UI names them. When git cannot build that tree (older than 2.40: no `merge-tree --merge-base`), the round is `full` and `mex start` says why. `baseMoved` in `review.json` is read only for rounds from before this rule, whose incremental diff may hold upstream edits; the UI says so
- a diff piped on stdin (no `--base/--head`) always gives a full round
- `@thread NN/id` on its own line in an aspect embeds a thread of an earlier round, read-only

Prompt file `aspects.md` (and `aspects-followup.md` for incremental rounds, same format):
- lives in the plugin (`skills/mex/`); a project can override it with its own `.mex/aspects.md` / `.mex/aspects-followup.md`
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
- text before the first `---` line (outside code, with an empty line before it) is the summary, after it the details. The line is required whenever there is text under the heading, even with no details; without it the file is malformed
- `mex aspect NN` (text on stdin) saves the file only when it follows these rules and otherwise prints what to fix. A malformed file that gets into `aspects/` anyway (edited by hand, or from before the check) shows the problems instead of a summary on the main page, and all its text as details on its own page
- a file with nothing but the heading means the aspect has nothing to show for this change: it counts as written but is not shown, nor listed in the next round's `previous.md`
- `![caption](media/<name>)` embeds a file from `media/`: images (`.png`, `.jpg`, `.gif`, `.webp`, `.svg`) as `<img>` linking to the full-size file, `.mp4`/`.webm`/`.mov` as a `<video>` player. Other image URLs are left as they are
- headings get ids made of their text (lowercase, runs of non-letters/digits replaced by `-`, repeats suffixed `-2`, `-3`...), and links to `#id` are rewritten to `/aspects/<aspect>#id` (`/aspects/<aspect>?round=NN#id` on a past round), so a summary item can link to its section of the details from the main page as well
- `@diff <path>[:<from>-<to>]` on its own line is replaced by the hunks of that file overlapping the range, trimmed to the range plus 2 lines of context (the whole file diff if no range). Line numbers are of the new version of the file (old version for deleted files). Unknown path or no overlapping hunk renders a visible placeholder instead of failing

Diff viewer (Code page and embedded snippets share it):
- collapse diffs for lock files, binaries
- unified plus split toggle (`/code?mode=split`), with Shiki highlighting
- GitHub-style expand (up/down by 20 lines, all) around hunks on the Code page and around embedded snippets; a snippet expands into the rest of the file's diff. Unchanged lines come from the working tree or HEAD, used only if they match the diff; otherwise expanding stops at the hunk edges
- embedded snippets show only the referenced hunks and link to the same place on the Code page
- comment thread can be started on any line
- "Viewed" checkbox in every hunk header, the same mark as a file's "Viewed" for one hunk: marks the changed lines the hunk shows, with a green bar on the left edge; nothing collapses. The marks are per line and shared, so a hunk viewed in a snippet is already marked on the Code page (half-checked there when the snippet showed only part of it) and in every other snippet of the same lines. A file whose every changed line is viewed is viewed, the same as one marked so itself: it counts in the progress and the tree and is collapsed when the Code page is opened; a file whose last hunk is ticked on the Code page stays open (the celebration stays with ticking the last file's "Viewed"). Unticking "Viewed" on a file takes the marks off its lines

Code page:
- a file tree on the left (directories first, single-child directories joined), resizable and collapsible; the diffs follow the tree's order. It highlights the file being read, shows status, `+/-` and comment threads per file, and filters by path or hides viewed files
- "Viewed" checkbox per file (and per directory in the tree) with a progress counter; a viewed file collapses. Marking the last one shows a short celebration with "Finish review"
- keyboard: `j`/`k` next/previous change (a run of changed lines, highlighted on the left edge), `n`/`p` file, `u` next unviewed file, `v` viewed and on to the next file, `x` collapse, `]`/`[` comment threads, `c` comment on the current change, `/` filter, `b` tree, `s` unified/split, `?` help

Slices (experimental):
- a change is reviewed in full or by slices: parts of it, each a page of text (one page, no aspects) and a part of the round's diff. A ribbon under the top bar lists "Full", the slices and "+"; it is there only when the round has slices. Picking a slice makes it the scope of the UI: the tabs become the slice's "Review" (`/slices/<id>`) and "Code" (`/slices/<id>/code`, the Code page over the slice's diff; shown disabled for a slice without one), "Full" brings the aspects, the whole diff and Decisions back. Going from scope to scope keeps the kind of page (code to code)
- the agent names the slices of a round that reviews the whole change, with aspects or diff-only, when the change has two or more parts that can be reviewed separately, whatever its size (the skill text, "Name the slices"): `mex slices` reads a `# title` and a line of what to explain for each (at least two) and has `slices.json` of the round written, once per round: by the server when one runs for the review (it numbers them after the slices the reviewer has asked for, also the ones being written), else by the command itself. Incremental rounds have no named slices. The server sees the file and has every named slice written, in parallel with the aspects; one that is not written when a server starts on the round is written then
- "+" opens a dialog for a question (Enter asks); the server creates the slice `sNN-<slug of the question>` and the UI opens it. Until the round has slices, "+" is after the last tab of the top bar
- a slice's diff is declared by its writer: `@slice <path>[:<from>-<to>]` lines right after the title (line numbers as for `@diff`; no range: the file as a whole), the same for a named slice and an asked one. A question that is not about a part of the change has none. The diff is cut by changes: a run of added and removed lines is in a slice whole or not at all, and a removal at the edge of a range belongs to it (`sliceDiff` in `core/slice.ts`; the UI cuts it from the round's diff)
- the named slices are to cover the change, and may overlap: once all of them are written or failed, what none of them holds is the slice "Other" (`otherDiff`), last in the ribbon, with a fixed page: "Changes not covered by the other slices" and its files. The changes of a slice that failed are in "Other". Slices asked with "+" do not count
- comments and viewed marks are the round's: a slice's file has the key of the file, so a hunk viewed or commented on in a slice is so in "Full" and in the other slices. "Viewed" on a file inside a slice marks only the changes the slice shows of it (as viewed lines). A ribbon item gets a check once every file of its diff is viewed, and shows nothing before that
- slices cannot be removed or rewritten; one that failed can be tried again
- the page is written by a headless read-only session of the agent, the same kind as the streaming answerer's but a new one for every slice, so several are written at once and comments are answered meanwhile. It gets the round as the answerer does (with the pages written so far), the names of the files in `media/` and the question (for a named slice also the list of the named slices, with its own marked); its reply is the slice. The instructions ask for the answer first, then an explanation that is clear and concise, with the code it talks about shown by reference and as long as it has to be, diagrams and tables. `MEX_EXPLAIN_MODEL` sets its model, the default is the agent's own; its stderr and failures are in `mex-explainer-<pid>.log` in the temp directory
- while it is written the page shows what the agent is doing ("Reading src/a.ts"), then the text so far: up to the last finished line, and without a code block that is not closed yet, so half a diagram is never drawn. Its item of the ribbon has a spinner and the question (the title it was named with) as its name until the reply's `# title` line is there
- the finished slice is a file of the round, `slices/<id>.md`: `# <title of a few words>`, the question as a `>` quote, the `@slice` lines, then the text. Edited by hand, it shows when the review is opened again (`mex serve`). A page that could not be written (the session failed, went silent for 5 minutes, replied with nothing) stays listed until the server stops, with the reason and "Try again"
- the answer is the details part of an aspect (`@diff`, `@thread`, mermaid, `media/`) plus `@code <path>[:<from>-<to>]` on its own line: those lines of the file as it is now in the reviewed project (the whole file without a range), highlighted, for code the change did not touch. Read-only, with "Open in Code" when the file is in the diff; an unknown path or range renders a placeholder
- a file name on the page opens that file in the side panel, in place of the comment margin and in its column, so the text keeps its width (`?file=<path>&lines=<from>-<to>`; closing it or Back brings the margin back; starting a comment on the text, or opening one of the page's threads from Conversations, closes it too). In a window of 1180px or narrower, where the margin goes under the text, the text and the file are stacked as an accordion: the file opens over the text, which is folded to a bar with its title; that bar unfolds the text and folds the file to its header at the bottom of the window, which unfolds it again. The file is shown whole, as it is now, scrolled to the lines, with the lines the change added marked. File names are links in the text (inline code that names an existing file by its path from the project root, optionally with `:<line>` or `:<from>-<to>`; a bare `name.ext` when exactly one file of the diff or of the page's snippets ends so) and in the headers of `@code` and `@diff` snippets. `GET /api/file?path=` serves the files of the reviewed project (`hosts/local/code/projectFiles.ts`): nothing outside it, a symlink that leads out included, nothing of `.git`, and nothing git ignores, so not `.env` or `node_modules` (asked in the repository the file is in, so a submodule's files follow its own rules; a file git could not be asked about is not shown either), and no file over 2 MB; such a name on a page is not a link and an `@code` of it shows nothing. The files are highlighted once and again when they change, so `@code` and the panel always show the file as it is now; the UI asks again when its window gets the focus back. "+" needs a project to look into: a review directory outside `.mex/reviews` without a `source/` snapshot has none
- comments: a selected piece of a page's text is a `text` anchor whose `aspect` is the page's id (ids start with `s`, an aspect's with its number); the answerer's session is given the pages along with the aspects
- slices belong to their round: a past round shows its slices read-only, a new round starts without any (rounds have independent slices). "+" is shown only on the latest round, while the review is not finished, when the server runs with `--agent`, and when there is a project for the agent to look into

Comments:
- github-like threads; anchored to a line or a range of lines of the diff (click a line number; drag along the numbers or shift+click for a range), to a whole file (the file header's "Comment on file"), to a selected piece of the text of an aspect or of a slice's page (`aspect` of the anchor is then the slice's id, `s…`; `mex threads` and the next round's `previous.md` name it as `slices/<id>.md`), or to a logged decision on the Decisions page: a selected piece of its text, or the decision as a whole ("Discuss" in the expanded decision)
- a new comment or a reply in a thread is answered by the streaming answerer (see the loop below), the answer shows up in the thread while it is being written; without the answerer it is forwarded to the agent and the answer is appended whole
- a thread in which the reviewer asks for changes to the code notes them (`changes` of the thread, numbered from 1): whoever answers ends the answer with a line `@change: <what to change>` for each new one, and these lines are kept out of the thread's text (`@change 2: <…>` rewords the thread's change 2, `@change 2: none` takes it back). The thread shows its requested changes, and the "Finish review" dialog starts the final review note with them, one line per change, for the reviewer to edit
- saved per round in `threads.json`; reopening a round shows its discussion, and questions left without an answer are handed to the agent again. `mex threads [--round NN]` prints them as markdown (to hand to whoever works on them), with a line under a quote telling what it follows in the text
- only the latest round takes comments; earlier rounds are read-only

Rounds in the UI:
- a round picker in the top bar when there is more than one; `?round=NN` in the URL, none means the latest
- an incremental round says what it is reviewed against; its Code page toggles between the changes since the previous round and the whole change (`?diff=full`, no comments there)

Agent ↔ UI loop (agent-agnostic, CLI-based):
- `mex start "<subject>" --target <name> --base <rev> --head <rev|WORKTREE>` (or `git diff ... | mex start "<subject>"`) - creates the next round of the target (see "Rounds"), copies the prompt into it, prints the kind of round and the list of aspects to generate. `mex start --reuse` works on the latest round of the current target: keeps `diff.patch` and the subject, refreshes `aspects.md` and keeps generated aspects for overwrite (dropping files the prompt no longer defines); `--reuse --clear` removes them. `/mex rerun <aspect>` uses the former, `/mex rerun` the latter
- the agent runs `mex start` with `--serve` (`mex start ... --serve --agent <claude|codex|pi|opencode|omp>`), which after making the round does what `mex serve` does: opens the review in the project's server and in the browser. There is one server for a project, with all its reviews (`/reviews/<name>/`), started in the background by the first command that needs it; it alone writes the files of a review, and the commands send it what they have. One command, because every command of its own costs the agent a model turn, seconds the reviewer spends waiting for the browser; for the same reason `--base MAIN` (`main`, or `master` without it) saves the agent a look at the branches. Then it saves the aspects one by one with `mex aspect NN`, which has the server check the text and write `aspects/NN-slug.md`
- after the last aspect the agent runs `mex wait` in a loop
- `mex wait` blocks until the UI emits an event and prints it as JSON to stdout:
  - `{type: "comment", id, anchor, text, history}` where `id` is the thread, `anchor` is `{kind: "line", file, side, line, startSide?, startLine?}` (a range when `startLine` is set), `{kind: "file", file}`, `{kind: "text", aspect, quote, before?}` or `{kind: "decision", decision, question, quote?, before?}` (a logged decision by its id, with its question; as a whole when there is no `quote`; `before` is the text right before the quote as the page shows it, absent only at the very start of the text: the same words may come more than once, and it tells which of them are meant) and `history` the earlier messages of the thread - agent answers with `mex answer <id> "<text>"` (or text on stdin), then calls `mex wait` again
  - `{type: "finished", note?}` - loop ends (the server goes on: other reviews may be open in it); `note` is the final review note the user wrote in the "Finish review" dialog (saved in `threads.json`, included in `mex threads` and the next round's `previous.md`). The note is the list of changes to make: `changes` holds what the threads asked for, and one that the note leaves out (the reviewer deleted its line) is not made without the user's confirmation - the agent warns about it in its last message; the changes the note does ask for the agent makes right away, in the same turn, without asking, and `mex threads` and `previous.md` say the same above the threads
- `mex serve --agent <claude|codex|pi|opencode|omp>` (what the skills run; the skill Pi, OpenCode and Oh My Pi share runs `--agent auto`, which tells them apart by the variables they set for their commands, else by the nearest ancestor process, and prints the commands the user runs the skill with, from `src/skills/commands.ts`): comments do not go to `mex wait` but to the streaming answerer, a headless read-only session of that agent the server runs itself (`claude -p` with stream-json, `codex app-server`, `pi --mode rpc` with its reading tools only, `opencode acp` with an agent of its own that may only read and search, `omp --mode=acp` with only `read`, `grep` and `glob`). It is started when the review is opened, so code can be commented on while the aspects are still being written, and again (when aspects were written since) at the agent's first `mex wait` or on a comment; it gets the round (diff, aspects, the slices written so far, `previous.md`, the decision log) as its first message and every comment as the next one (a comment on a decision with that decision in full); its reply is the answer. What it has written so far reaches the UI as `draft` events; until it writes, they carry what it is doing ("Reading src/a.ts", from its tool calls), which the waiting thread shows instead of "Agent is thinking". A session is replaced by a new one when the round it was given has changed (an aspect or a slice was added, a new round). `MEX_ANSWER_MODEL` sets its model, the default is the agent's own. When the session cannot be started or fails on a comment (also: nothing written for 5 minutes, an empty reply), that comment goes to `mex wait` as before, its thread says why the answer is not streamed, and the next comment gets a new session. After three failures in a row the answerer gives up: all comments go to `mex wait` and the top bar says "answers are not streamed" with the reason. The session's stderr and every failure are also in `mex-answerer-<pid>.log` in the temp directory
- `mex wait` returns periodically with `{type: "timeout"}` so it fits shell command time limits; agent just calls it again
- while the review is open the terminal is busy: user talks to the agent through the UI until "Finish review" is pressed
- the server tells what the agent is doing from what it can observe (the agent reports nothing while it writes): its `mex wait` calls, its process (`mex serve --agent` finds the agent's process among its ancestors and passes the pid to the server; a `mex serve` on a running server re-registers it) and the files it writes. The UI shows "agent working", "agent connected" (in the `mex wait` loop), "agent stopped" (its process has exited) or "agent away" (it left the `mex wait` loop, or nothing was written for 10 minutes - an interrupted session, most likely). When the agent stopped with aspects still missing, the spinner goes and the main page says how many were not written. A thread waiting for an answer says whether anybody answers. The finished banner says only what is known: the agent took the event, or it has not yet. The server stops after 30 minutes in which no page is open on an unfinished review, no agent waits with `mex wait` and nothing is being written

Skill commands (as typed in Claude Code; README.md has those of the other agents):
- `/mex <what to review>` - full run; a later run on the same target reviews what changed since the previous round
- `/mex <what to review> full` - review the whole change again; `fresh` - forget earlier rounds
- `/mex <what to review> diff-only` - no aspects: only the code diff, open on the Code page, with comments answered as usual. Only the word `diff-only`, anywhere in the request, turns the mode on; `diff` by itself does not
- `/mex rerun` - regenerate all aspects for the stored diff with the current `aspects.md`
- `/mex rerun <aspect>` - regenerate one aspect (matched by its number or a part of the question)
- `/mex:customize` (`/mex customize` in OpenCode, `/skill:mex customize` in Pi and Oh My Pi) - `mex customize` copies the built-in `aspects.md` and `aspects-followup.md` to the project's `.mex/` (skipping existing ones), so the prompt can be edited per project and tried with `/mex rerun`

Setup (the plugin is loaded in place from the checkout, so edits apply on the next run):
- `pnpm install && pnpm run build` in the checkout (`dist/` is not committed); working on mex needs Node 22.6+, since the dev server and the unit tests run the TypeScript sources with `--experimental-strip-types`, while the built plugin runs on Node 20+ (CI checks that)
- `claude --plugin-dir /path/to/mex` in the project to review, then `/mex uncommitted changes`
- after changing the UI or the CLI: `pnpm run build` again; the `mex` skill is generated: edit `src/skills/mex.md` or `VARIANTS` in `src/skills/build.ts` and regenerate the `SKILL.md` files with `pnpm run build:skills` (`pnpm run build` does it too; a unit test fails when the committed files are out of date); changing `aspects.md` needs nothing
- Codex has no `--plugin-dir`, and an installed plugin is a copy: `pnpm run codex:install` builds and (re)installs the plugin from the checkout, run it after every change and start a new Codex session; `pnpm run codex:uninstall` removes it and the local marketplace

Codex packaging: `.codex-plugin/plugin.json` points at `codex/skills/`, Codex versions of the two skills (Codex has no `${CLAUDE_PLUGIN_ROOT}`, `$ARGUMENTS` or `allowed-tools`; the skill finds `exe/mex` relative to its own directory, and `agents/openai.yaml` turns off implicit invocation). The `mex` skill of both is generated from one text (see "Setup"); the customize instructions are not, so a change to `skills/customize/SKILL.md` has to be repeated in `codex/skills/customize/SKILL.md` and `standalone/mex/customize.md`. Codex's sandbox blocks binding and connecting to localhost, so the Codex skill runs every `mex` command with escalated permissions.

Distribution (see README.md, "Install"):
- `.github/workflows/plugin.yml` runs on every push to `main`: typecheck, tests, build, then publishes the built plugin (`dist/cli.js` has its dependencies bundled in, so there is no `node_modules`) as a single force-pushed commit to the `plugin` branch
- the Claude Code marketplace is on `main`: `.claude-plugin/marketplace.json` lists the plugins with sources that point at the `plugin` branch (`github` for mex, `git-subdir` for mex-breadcrumbs, both with `ref: plugin`), users add it with `claude plugin marketplace add evilmartians/martian-explainer`; the workflow leaves that file out of the `plugin` branch
- for Codex the `plugin` branch is still the marketplace: `.agents/plugins/marketplace.json` lists the plugin at `./`, `codex plugin marketplace add evilmartians/martian-explainer --ref plugin`
- for OpenCode, Pi and Oh My Pi the `plugin` branch also carries `standalone/mex/`, an Agent Skill that works as a directory of its own: the generated `SKILL.md`, `customize.md` for the `customize` argument, its own copy of `dist/` and the built-in prompts in `skills/mex/`, where the CLI looks for them. `npx skills add` installs that directory (README.md, "Other agents")
- each build stamps the version in both `plugin.json` files as `<version>-<commit>`, because installed copies are refreshed only when the version changes

Dev loop without an agent:
- `fixtures/<name>/` - saved target directories (rounds with a real `diff.patch` plus the generated aspects); `fixtures/sample` has a full round with comments and an incremental round that answers them, `fixtures/images` a diff of images (`mex serve --review fixtures/images`), `fixtures/grill` a grill (`/mex:grill`) with answered, skipped and open questions
- `pnpm run dev` - serves `fixtures/sample` with the Vite dev server (hot reload) on top of a `mex serve --foreground` process on port 3719
- `mex serve --review <dir> --no-open` serves any target directory with the built UI
- `pnpm test` - unit tests for the diff parser, `@diff` resolution and the aspect file format
- a real `.mex/reviews/<target>/` from any project can be copied into `fixtures/` to become a test case

Design:
- neutral GitHub-like look
- light theme only (no dark mode for now)
- no branding

Not in this prototype (was in prototype 1 or came up while scoping):
- change requests accumulated during the review and handed to the agent at the end
- change classification (bugfix / feature / refactoring) picking different aspect sets - if needed later it is just several `aspects.md` files
