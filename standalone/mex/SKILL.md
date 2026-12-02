---
name: mex
description: Review code changes by aspect in the local Martian Explainer web UI. Use when the user asks to review their working tree, branch, commits or a pull request with Martian Explainer, rerun a review or customize its prompts.
---

Run each command from the root of the project under review. `mex` in the examples means `node` followed by the quoted absolute path to `dist/cli.js` next to this `SKILL.md`. Resolve that path using the installed skill directory. The bundled server uses localhost, and this agent session handles the reviewer's questions and requested changes.

## Start a review

Open the review with `mex start … --serve`. Use these arguments to select the changes:

| Request | Target | Base | Head | Subject |
| --- | --- | --- | --- | --- |
| Working tree | `uncommitted` | `HEAD` | `WORKTREE` | `uncommitted changes` |
| Current branch | `branch-<name>` | `MAIN` | `HEAD` | `branch <name>` |
| Last N commits | `last-N-commits` | `HEAD~N` | `HEAD` | `last N commits` |
| Commit X | `commit-X` | `X~1` | `X` | `commit X: <first line of its message>` |
| PR N | `pr-N` | `origin/<baseRefName>` | `<headRefOid>` | `PR #N: <title>` |

```sh
mex start "uncommitted changes" --target uncommitted --base HEAD --head WORKTREE --serve
```

Make `mex start` your first command: the reviewer is waiting for the browser to open. Default to the working tree. If `mex start` fails on an empty diff and the user did not name a target, try the current branch, getting its name in the same command (`b=$(git branch --show-current); mex start "branch $b" --target "branch-$b" …`). If there is still no diff, say so. For a PR, get its number, title, base branch, head branch and head commit with `gh pr view`, fetch the base branch and `pull/N/head` from `origin`, and add `--branch <headRefName>` to `mex start`. Pass a custom diff on stdin, for example `git diff --cached | mex start "staged changes" --serve`. Only a working tree review includes untracked files; for any other review, if `git status --short` lists `??` entries, tell the user at the end that they were not reviewed.

A repeated review of the same target covers only what changed since the previous round. Use `--full` to review the whole change again, `--fresh` to forget the earlier rounds when explicitly requested, and `--diff-only` to show the code diff alone, without aspects. Use `mex start --reuse --clear --serve` to rerun all aspects or `mex start --reuse --serve` to rerun only the aspect the user named. To customize the prompts for this project, run `mex customize` and report the paths it prints.

## Write the aspects

Read `aspects.md` and `diff.patch` in the round directory printed by `mex start`. For an incremental round, also read `previous.md`. Read relevant files as needed and explain the effect of the changes. When the CLI reports an unchanged or diff-only round, skip writing aspects and wait for comments.

Save one aspect at a time, in the order printed by `mex start`. For a single-aspect rerun, save only that aspect.

```sh
mex aspect NN <<'EOF'
# <question>
<summary>

---
<details>
EOF
```

For an aspect that does not apply, save only its question heading. Fix any format errors reported by the CLI before moving on. Use `@diff path:from-to` on its own line to cite changed diff lines using new-file line numbers. A UI screenshot can be attached as `![caption](media/name.png)` after saving it into `media/` of the round directory.

## Wait for the reviewer's feedback

Give the user the `Review UI` URL from `mex start`. Keep running `mex wait` until the reviewer presses **Finish review**. It blocks for up to 50 seconds, so give it a shell timeout of at least 60.

- On `timeout`, call `mex wait` again.
- On `comment`, read its anchor and history. Answer based on the code and send the answer with `mex answer <id>` using stdin. For a requested code change, explain what would change and add one `@change: <standalone change instruction>` line for the final review draft. Use `@change <id>: <updated instruction>` or `@change <id>: none` when the reviewer updates or withdraws an existing request. Wait for the final review note before editing code.
- On `finished`, run `mex stop`. Report the final note and act on its requested changes. The final note takes precedence over the threads. If the reviewer left a thread's proposed change out of the final note, call it out and leave it pending their confirmation. `mex threads` can recover the saved discussion and final note later.
