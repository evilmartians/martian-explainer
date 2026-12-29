# Aspects

An aspect is a question about the change plus the agent's answer to it. Aspects are defined in `aspects.md`:

- the text before the first `##` heading is the preamble - instructions common to all aspects (tone, length, what to avoid)
- each `##` heading is one aspect; the heading is the question shown in the UI, the body under it is extra instructions for that aspect (may be empty)
- order of headings is the order in the UI

The file ships with the skill (`skills/mex/aspects.md`), together with `aspects-followup.md` for follow-up rounds. A project can override them with its own `.mex/aspects.md` and `.mex/aspects-followup.md`: `/mex:customize` (`/mex customize` in OpenCode, `/skill:mex customize` in Pi and Oh My Pi) copies the built-in files there to start from. Edit it, then `/mex rerun` (or `/mex rerun <aspect>`) to see the result on the last review.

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

A navigation bar on top switches between the pages:

- Main - the list of aspects: the question followed by its summary. Each aspect is clickable and opens its details page.
- Code - GitHub-like diff of all the changes, with a collapsible file tree on the left. Files can be marked as viewed (the tree shows how many are left), and the keyboard moves through it: `j`/`k` from change to change, `n`/`p` file to file, `v` marks the file viewed and goes on to the next one, `c` comments on the current change, `?` lists the rest. A changed image is shown before and after: side by side, with a swipe line, or as an onion skin. The server reads both versions from the project's git objects by the ids in the diff, so nothing is shown for a diff whose objects were never fetched.

- Decisions (alpha, Claude Code only) - the technical decisions behind the change, logged on the reviewed branch (see "Breadcrumbs" below). The link shows up only once there are some, so projects that do not log decisions see no trace of it. Each is a collapsed block with the question on top; expanding it shows the decision, why, the options not taken, the files it shaped (linked to the Code page when they are in the diff) and details such as an approved plan. A filter narrows the list to one source: the agent's own calls, discussed, asked, approved plans. A decision can be discussed like the rest of the review: select any piece of it, or expand it and press "Discuss" for the decision as a whole. The page updates as the agent logs more.

- Slices (experimental) - a change is reviewed in full or by slices: parts of it that can be reviewed one by one, such as the backend and the frontend, or a bug fix and a feature that came together. A slice is one page of text about its part plus that part of the diff. The agent names the slices when it starts a review of a change that has such parts (`mex slices`); "+" asks a question of the reviewer's own, about the change or the code around it, and the answer is a new slice. Either way a separate read-only session of the agent writes the slice: the page opens at once and fills in as it is written, and it declares which part of the diff is its own. A thin ribbon under the top bar lists "Full", the slices and "+", and is there only when the round has slices; picking a slice makes it the scope of the Review and Code tabs. What the named slices leave out is the slice "Other". Comments and viewed marks are shared between the whole change and the slices. A file name on a slice's page opens that file in a panel beside the text. "+" is there only while the server has an agent to write the slices (`mex serve --agent`, what the skills run) and a project for it to look into, and the review is not finished. Every round has its own slices.

Aspect details page - the details part of the aspect rendered as prose with the referenced diffs inline. Back link to Main.

Comments - GitHub-like comment threads, available on any piece of text of an aspect or of a slice's page (select text, comment), on any line of a diff (on the Code page and in embedded snippets) and on the logged decisions. A comment is answered by a separate read-only session of the agent that the server runs, so the answer appears in the thread as it is written, and the thread can continue. If that session fails, the thread shows why and offers "Retry". The agent in the terminal answers only when the review was opened without one (no `--agent`).

# Breadcrumbs: the decisions behind a change

> [!WARNING]
> Install mex-breadcrumbs only per project (`--scope project` or `--scope local`). Installed for your user, it runs in every project and every Claude Code session: it adds instructions to each session and writes logs into every repository, which is untested.

Alpha, Claude Code only. While an agent implements something it settles questions: some the user answers (in a planning session, in discussion, by picking an option), many it answers itself with a sensible default. A separate plugin, `mex-breadcrumbs`, logs them so the review can check the decisions, not only the code; the Decisions page shows them. Enable it in the project:

```
claude plugin install mex-breadcrumbs@mex --scope project   # for everyone on the project
claude plugin install mex-breadcrumbs@mex --scope local     # only you
```

The agent logs the decisions only it knows about with a shell command, so Claude Code may ask for permission each time.

# Grill: the open questions of an idea

Experimental, Claude Code only. `/mex:grill <idea>` works on an idea before anything is built. `<idea>` is the idea itself or a way to get it: a task id (`/mex:grill XXX-123`), a link, a file. The agent reads it, opens the UI, then reads the code the idea touches and lists the questions the idea leaves open: the ones neither the idea nor the code answers, whose answer changes what gets built.

The page is that list. Each question is a block: its title, a short description of what is to be decided (with the options, with a small bar graph and the reason under one where the agent predicts a medium or high complexity of the change, and a badge on the one it recommends), and an "Answer" button. The button opens the chat of that question, the same comment thread as everywhere else, answered by the same read-only session of the agent. You discuss the question there for as long as it takes; when the agent sees that you have decided, it notes the answer, which then shows in the block, and the question is marked as answered. When the decision makes the change more complex than it had to be, a line under the answer says what it adds, with the same bar graph as the options. The chat stays: say that you changed your mind and the answer changes. An answer may open new questions, which appear at the end of the list, and may make other questions irrelevant: those get a "no longer relevant" label with the reason and move below the rest, where "Take up again" brings one back. Short of that, an answer leaves notes on the open questions it bears on ("partly answered: …", "the read-only option is out: …"), each shown on that question with the question it came from. "Accept recommendation" takes the agent's recommendation as the answer in one click (and says so in the chat, so the agent still looks at what it means for the other questions), and you can add questions of your own: the same read-only session reads the code and adds an explanation, options and a recommendation under what you wrote, so your question can be answered like the others. "Find more questions" sends the agent back to the idea and the code with your answers so far, to add what it finds.

"Finish" opens a dialog with every question and its answer in a box of its own, to read through, correct, or fill in on the spot, and a note for the agent on what to do next. The agent gets the answers and the note. It does not start building unless the note says so.

A grill is saved in `.mex/reviews/grill-<name>/` (the name is the task id, or the idea in a few words), so running the same `/mex:grill` again opens it with its questions and answers; `/mex:grill <idea> fresh` starts over. With the breadcrumbs plugin on, the agent logs the answers as decisions, and a later `/mex` review of the work shows them on its Decisions page.

How it is built: a grill is kept like a review with one round and no diff, and a question is a comment thread that exists before anything is said in it (`Thread.grill`). So the server, `mex wait` and `mex answer` work on it as they are. A grill does not become the project's current target: `mex grill` prints its directory and the skill passes it to every command as `--review`, so a grill and a review can be open in one project at once, each in a server of its own. Whoever answers a thread ends the reply with `@answer: <the decision>` once the user has decided, `@question: <title> | <description> | <option> | <option>` for each question it opens (the options are shown as a list; one that starts with `[medium: <why>]` or `[high: <why>]` gets a small bar graph of the level and the reason under it, `[low]` is not shown; `recommended` after the level, as in `[low, recommended: <why>]`, gives the option a badge and makes it what "Accept recommendation" takes), `@complexity: [medium: <what it adds>]` or `[high: <what it adds>]` when the decision makes the change more complex than it had to be, `@irrelevant <id>: <why>` for each question the decision makes moot and `@note <id>: <what it means there>` for each question it bears on, the same mechanics as `@change:` in a review.

The feature lives in folders of its own, and the review's code only names it:

- `src/core/grill/`: the types (`types.ts`), the questions (`questions.ts`), how their descriptions are rendered, with the complexity of the options (`render.ts`), and the lines of notes (`notes.ts`);
- `src/hosts/local/store/grill.ts`: starting and reopening a grill;
- `src/server/grill/`: `GrillComments` (`comments.ts`), the review's `Comments` plus the questions; the routes under `/api/reviews/<name>/grill` (`routes.ts`); the prompt of the session that runs the discussions and explains the questions the user adds (`brief.ts`), and how those questions get to it (`explain.ts`, a job of the kind `question`);
- `src/cli/grill.ts`: `mex grill` and `mex question`;
- `src/ui/grill/`: the page with its own layout, finish dialog and stylesheet;
- `skills/grill/SKILL.md`: the prompt of the agent that finds the questions.

What the review's code knows of it:

- `src/core/types.ts`: `RoundInfo.grill`, the `grill` anchor and field of a thread, `findingMore` and `explaining` in the threads' state, and what a grill adds to the agent's events (`question` and `others` on a comment, `questions` on `finished`, the `more` event).
- `src/core/round.ts`: `ReviewMeta.grill`, which `roundInfoOf` passes on. `src/hosts/local/store/rounds.ts`: `targetKind`, by which the server picks what to run, `mex start` refuses to make a round in a grill and `mex grill` refuses a review. `src/core/anchor.ts` describes the `grill` anchor.
- `src/server/comments.ts`: `GrillComments` subclasses `Comments`. It fills in four hooks (`noted`, `hide`, `finishedInfo`, `current`), wraps `state`, `answer`, `finish`, `wait` and `undeliver`, and for that uses the threads, the id counter and the queue, with `queueForAgent`, `save` and `changed`, which are `protected` for it. A change to how `Comments` keeps its threads or its queue has to be checked against it.
- `src/server/answerer.ts`: the `Brief`, and `run`, by which a grill has a question explained. (It also asks `Comments.current` for a comment as it is when its turn comes; that holds for a review too.)
- `src/server/openReview.ts`: the target's kind picks the brief and the class of its comments, and `/grill` goes to the grill's routes. `src/server/index.ts` starts one (`POST /api/grills`).
- `src/cli/index.ts`: the grill's commands, and `mex threads` prints a grill with `formatGrill`.
- `src/ui`: `App.tsx` picks the layout; `CommentThread` takes the wording of its reply box as props; `ThreadList`, `Details` and `threadFocus.ts` each have a case for the `grill` anchor.

A target is a grill when the `review.json` of its round says `grill: true`. It is kept under `grill-<slug of the name>`, with six characters of a hash after it when the slug lost a part of the name (another script, more than about 40 characters). A review cannot be started in it, and a grill does not replace a review that has such a name. `fixtures/grill` is a saved grill to work on the UI with: `mex serve --review fixtures/grill`.

# Iterating on prompts and UI

The whole point of the second prototype is to make this loop fast:

- Prompts: edit `aspects.md` or `aspects-followup.md` (the built-in ones, or a project's own copies made by the customize command), run `/mex rerun` (or `/mex rerun <aspect>`), look at the result.
- Output: every aspect is a markdown file in the review directory. Edit it by hand and open the review again (`mex serve`), and the browser shows it - useful to check how something would look before touching the prompt. A file that breaks the format is shown with what is wrong with it instead of its summary.
- UI: the repo ships a fixture review (a saved real review directory), and the UI dev server runs against it with hot reload, no agent involved. Any real review directory can be copied into fixtures.
- Different projects: the plugin is loaded in place from the local checkout (`claude --plugin-dir`), so edits to `aspects.md` apply on the next `/mex` run in any project; the `mex` skill is generated, so an edit to `src/skills/mex.md` needs `pnpm run build:skills` first, and UI and CLI changes need `pnpm run build`. See MVP.md, "Setup".
- Breadcrumbs plugin: `pnpm run build` also bundles it into `plugins/breadcrumbs/dist/breadcrumbs.js`; load it next to mex with `claude --plugin-dir <mex> --plugin-dir <mex>/plugins/breadcrumbs`. Hooks and the bundle are read at session start: rebuild, then restart or `/reload-plugins`.
