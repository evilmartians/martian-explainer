---
name: mex
description: Martian Explainer - explain a code change by aspects in a local web UI. Use when the user asks to review changes with mex (uncommitted changes, this branch, a PR, last N commits) or to rerun a review.{{frontmatter}}
---

Explain the change {{change}} from several aspects and show the result in the mex web UI. The UI is the output of this skill; keep your chat messages to one or two lines.

{{cli}} Run it from the root of the project being reviewed.

{{setup}}## 1. Start a round of the review

One command starts the round and opens the UI: `mex start` with `--serve --agent {{agent}}`. Make it your first command, alone, whenever the request is one of the table below: do not look at the repository first (no `git status`, no `git log`, no listing of earlier reviews), the reviewer is waiting for the browser to open.

If the request starts with `rerun`, go to step 2 after one of:

```
{{mex}} start --reuse --clear --serve --agent {{agent}}   # rerun: all aspects will be rewritten
{{mex}} start --reuse --serve --agent {{agent}}           # rerun <aspect>: the other aspects stay
```

Otherwise turn the request into a target (a stable name for what is reviewed), a base and a head, and run `mex start` with a short human subject. The CLI takes the diff from git itself. An empty request is `uncommitted changes`; when that fails on an empty diff, it is `this branch`.

| request | target | base | head | subject |
|---|---|---|---|---|
| uncommitted changes, my changes, working tree | `uncommitted` | `HEAD` | `WORKTREE` | `uncommitted changes` |
| this branch | `branch-<name>` | `AUTO` (the CLI takes `main` or `master`, or the base of the pull request of a stacked branch), or `MAIN` or the branch the user names (`this branch against X`) | `HEAD` | `branch <name>` |
| last N commits | `last-N-commits` | `HEAD~N` | `HEAD` | `last N commits` |
| commit X | `commit-X` | `X~1` | `X` | `commit X: <first line of its message>` |
| this PR, PR N | `pr-N` | `origin/<baseRefName>` | `<headRefOid>` | `PR #N: <title>` |

Add `--branch <headRefName>` for a PR, so the review shows the decisions logged on the PR's branch, if any were logged in this checkout.

```
{{mex}} start "uncommitted changes" --target uncommitted --base HEAD --head WORKTREE --serve --agent {{agent}}
```

The branch name is the checked-out one; when you do not know it, put `git branch --show-current` into the same command (`b=$(git branch --show-current); ... --target "branch-$b"`), not into a command of its own.

For a PR, first `gh pr view [N] --json number,title,baseRefName,headRefName,headRefOid`, then `git fetch origin <baseRefName> pull/N/head` so both commits exist locally.

Anything else that is a valid `git diff` argument (staged changes: `--cached`) is piped instead; such a review always covers the whole change:

```
git diff --cached | {{mex}} start "staged changes" --serve --agent {{agent}}
```

If the request ends with `full` (or asks for the whole change, a full review), add `--full`; with `fresh` (start over, forget earlier reviews), add `--fresh`.

If the request contains the word `diff-only`, add `--diff-only`; the rest of the request says what to review. The round then has no aspects: the reviewer gets the code diff alone (by slices, when the change has parts) and asks questions on it. Nothing else turns this on: the word `diff` by itself is a part of the description (`review the main vs current branch diff` is a normal review of this branch).

`mex start` prints the name of the review as `Review: <name>`. **Pass it as `--review <name>` to every `mex` command that follows**: another review may be started in the same project meanwhile, and a command without it would go to that one. Then come the round directory (e.g. `.mex/reviews/branch-iterate/02`), what kind of round it is, the prompt file it copied there, the exact list of aspects to write, and last, as `Review UI: <url>`, where the review is open. Rounds of the same target build on each other:

- `Round NN: reviews the whole change` - the first review of this target, or `--full`. Also when the base of the change moved since the previous round (a rebase) and git could not separate the base's changes from the new work; the output then says so, and the round is written like a first review.
- `Round NN: incremental` - the target was reviewed before and has changed since. `diff.patch` holds only the changes since the previous round, `previous.md` the previous round's comments and summaries, and the prompt is a follow-up prompt that asks how the comments were addressed. When the output says the base of the change moved, `diff.patch` leaves out what came with the new base; in a file it lists as conflicted, conflict markers in the removed lines are the conflict as git left it (between the previous round's version and the new base) and the added lines are how it was resolved.
- `Unchanged: ...` - nothing changed since the latest round. Write nothing: the reviewer has that round with its discussion back, continue with step 3.
- `Diff only: ...` (after the line about the round) - a `--diff-only` round. Write no aspects: the browser is open on the code diff. Read `diff.patch` in the round directory, name the slices if the round reviews the whole change and the change has parts ("Name the slices" in step 2; it is all you write for this round, and an incremental round gets none), and continue with step 3.

One request opens one review. Once `mex start --serve` has opened it, never start another one for the same request, whatever you learn about the change afterwards: a second browser window confuses the reviewer, who is already reading the first. This holds also when the diff has more in it than the user probably meant, as for a branch stacked on another branch, where the diff from `main` has the changes of both. Explain the diff that is open.

What a branch was compared with is in the output of `mex start` when the branch looks stacked. Pass it on in one line of the message that says the review is open. `Compared with X, the base of the branch's pull request`: say so, and that `{{review}} this branch against main full` shows everything. `Compared with the main branch, but this branch may be stacked on X` (or you see it yourself in the diff): say how to review only the top branch, `{{review}} this branch against X full` or, when it has a pull request, `{{review}} PR N`. Only the user starts either review.

It fails on an empty diff, and then opens nothing; in that case tell the user there is nothing to review and stop. With `--head WORKTREE` the diff includes untracked files that are not ignored. A piped diff and a `--head <rev>` review do not; there, if `git status --short` lists `??` entries, mention in your final message that they were not reviewed.

## 2. Name the slices and write the aspects

The UI is open by now: `--serve` started the server in the background and opened the browser. If you started the round without it, run this before reading anything:

```
{{mex}} serve --review <name> --agent {{agent}}
```

The reviewer gets the code diff at once and reads it while you write; the page shows how many aspects are ready and picks up each one as soon as it is saved. With `--agent` the server answers the reviewer's comments itself, in a separate read-only session of the agent, so that an answer appears in the thread while it is being written.

Read `aspects.md` in the round directory. It is the prompt: the text before the first `##` is the rules and the output format, every `##` is one aspect to write. Read `diff.patch` there (and `previous.md` for an incremental round). Read the source files around the change when you need them to understand it, but explain the change, not the files.

### Name the slices

A change that has parts can be reviewed part by part: each part is a slice, a page about it with its share of the diff, which the reviewer picks in a ribbon under the top bar. You only name the slices; the server has each one written by a separate session of the agent, while you write the aspects.

Do it in a round that reviews the whole change (with aspects or `--diff-only`), right after reading `diff.patch` and before the first aspect. Not in an incremental round, and not for `rerun`: the round keeps the slices it has.

Name slices only when the change has two or more parts that can be reviewed separately, each making sense without the others: the backend and the frontend of a feature, a bug fix and a new feature that came together, a refactoring and the behaviour change built on it, the mechanism and its use in several places. The size of the change does not decide it: a big change with one purpose has no slices, a small one with two unrelated purposes has two. When in doubt, name none: the reviewer can ask for a slice themselves.

```
{{mex}} slices --review <name> <<'EOF'
# <title of the part, two to four words>
<one or two lines: what belongs to this part and what its page should explain>
# <title of the next part>
<...>
EOF
```

Two to six parts that together cover the whole change: say in each one's lines what belongs to it (the directories, the files, the behaviour) clearly enough that two writers who do not see each other's work would not both leave a file out. Tests, migrations and configuration go with the part they serve. What still falls between the parts is shown to the reviewer as a slice of its own, "Other". The command is run once per round; it fails when the round has its slices already.

### Write the aspects

Write the aspects in the order `mex start` printed them, and save each through the CLI, never by writing the file yourself. **One aspect per command**: write it, run the command, and only then write the next. Never put several aspects into one command or send several of these commands at once: the reviewer reads each aspect as soon as it is saved, and none of them is saved until you have written them all.

```
{{mex}} aspect NN --review <name> <<'EOF'
# <question>
...
EOF
```

`NN` is the aspect's number. The command checks that the text follows the aspect file format and saves it only then; otherwise it saves nothing and prints what is wrong. Fix it and run the command again; do not move on to the next aspect until it is saved. To change a saved aspect, save it again the same way. For `rerun <aspect>` write only the matching aspect (match by its number or by words of its question); for plain `rerun` write all of them.

Format reminders (the full rules are in `aspects.md`):
- Write the aspect question and all subheadings in the same language as the review text, including on reruns. If an older round prompt asks for the question verbatim, translate it when needed to preserve its meaning in the review language.
- `# <question>` first, then the summary, then a line with `---` (with an empty line before it), then the details. The `---` line is required in every aspect that has text, whatever its own instructions say about the summary and the details; it is the only way the page tells them apart.
- An aspect with nothing to show for this change is the `# <question>` line alone; the UI hides it. Still save it, or the page keeps waiting for it.
- `![caption](media/name.png)` on its own line embeds a screenshot or video saved into `media/` of the round directory. Capture them only for the UI aspect, only when the project gives you a way to, and before saving that aspect so it never references a missing image.
- `@diff path:from-to` on its own line embeds that part of the round's `diff.patch`. Line numbers are new-file numbers: take them from the hunk headers `@@ -old,len +new,len @@` and count from `new`. Every range you reference must contain changed lines; the UI shows a red placeholder for a reference that matches nothing.
- `@thread NN/id` on its own line embeds a comment thread of an earlier round (ids as in `previous.md`).

## 3. Wait until the review is finished

Tell the user in one line that the review is open at the `Review UI` URL and that you go on when they finish it. Then run:

```
{{mex}} wait --review <name>
```

{{waiting}}

- `{"type":"comment","id":N,"anchor":{...},"text":"...","history":[...]}` - the user asked something, and the server has no session of an agent to answer it, so it is yours to answer (rare: normally you never see comments). `anchor` is one of: lines of the diff (`{"kind":"line","file","side","line"}`; `side` is `old` for deleted lines, `new` otherwise; a range of lines also has `startSide` and `startLine` and runs from there to `side`/`line` in the order of the unified diff, so it may start in deleted lines and end in added ones - read the whole range; in an incremental round the lines may be ones `diff.patch` does not have, as the user also reads the whole change: a line of the `new` side is that line of the file as it is now, and an anchor with `"patch":"full"` is read in `full.patch`: its deleted lines are numbered as there, and a range has the deleted lines that patch has between its ends), a file as a whole (`{"kind":"file","file"}`), a passage of an aspect (`{"kind":"text","aspect","quote"}`; `before`, when there is one, is the text right before the quoted words as the page shows it: the same words may come more than once in that text, and it tells which of them are meant; when `aspect` starts with `s`, as in `s01-how-it-restarts`, the passage is of `slices/<aspect>.md` in the round, the page of a slice: one you named, or one the server wrote to answer a question of the user's), or a decision of the Decisions page (`{"kind":"decision","decision","question"}`: the logged decision with that id and question as a whole, or with `quote` that passage of it, with `before` as above; the log is the branch's `.jsonl` file in `.mex/breadcrumbs/`). `history` holds the earlier messages of the same thread, and `changes`, when there are any, the changes to the code the thread has noted so far, each with its `id`. Answer it from the code (read whatever you need), briefly and concretely, in markdown, then:

  ```
  {{mex}} answer N --review <name> <<'EOF'
  <your answer>
  EOF
  ```

  and run `mex wait` again, as before. If the user asks for a change to the code, do not make it: changes are made after the review, from the final note. Say in a sentence what would change, and end the answer with a line of its own for each change asked for, `@change: <the change as an instruction that stands on its own: what to do and where, on one line>`. These lines are not shown in the thread: each becomes an item in the draft of the user's final review note. Write one only for a change the user asks for, not for a question or an idea of yours. The comment's `changes` are already noted, so do not repeat them: `@change 2: <the change as it is now>` rewords the one with `id` 2 when the user adjusts it, `@change 2: none` takes it back.
- `{"type":"finished","note":"...","changes":[...]}` - the user pressed "Finish review". `note` is their final review note (absent when they left none): the overall verdict and what they want done, which outranks the individual threads when they conflict. It is also the list of changes to make: its draft starts with the changes noted in the threads, and the user edits it. `changes` (absent when there are none) holds every change the threads asked for, as `{"thread","text"}`. Then, in the same turn:

  1. Reply briefly: the review is closed, the final note quoted in full if there is one, and the questions asked (if any) as a short list so the user has a record.
  2. Make the changes the note asks for, starting at once. Finishing the review with that note is the user's instruction to make them, so do not ask whether to go ahead and do not end your turn to wait for one. `mex threads --review <name>` prints the saved threads with the final note as markdown, for when an item needs the discussion behind it. When there is no note, or the note asks for no change, there is nothing to make.
  3. The one thing that needs the user's confirmation is a change in `changes` that the note does not cover, in whatever words: the user took it out of the note (with no note, that is all of them). Never make such a change on your own. This holds back those changes alone, not the ones the note asks for.

  End with a short message: what you changed, the requested changes the note leaves out (if any) with a line that they will not be made unless the user confirms, and that running the same `{{review}}` again reviews only what changed and how the comments were addressed. For the record, `{{review}} <what> full` reviews the whole change again, `{{review}} <what> diff-only` shows only the diff, without the aspects, `{{review}} rerun` regenerates the aspects of the latest round, and `{{customize}}` copies the prompts into the project for editing; mention these only when the user asks what else they can do.

Do not stop the server (`mex stop`): the page goes on working after the finish, and the server of a review stops by itself when nobody uses it.

If `mex wait` fails, tell the user what it says and stop: the server was stopped, or mex was updated meanwhile. Until the `finished` event you write nothing else to the chat on your own, except an answer that could not be delivered (because `mex answer` failed).
