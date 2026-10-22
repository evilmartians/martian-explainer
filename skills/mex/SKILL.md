---
name: mex
description: Martian Explainer - explain a code change by aspects in a local web UI. Use when the user runs /mex with what to review (uncommitted changes, this branch, a PR, last N commits) or /mex rerun.
argument-hint: [what to review | rerun [aspect]]
disable-model-invocation: true
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/mex *), Bash(git diff *), Bash(git status *), Bash(git rev-parse *), Bash(git log *), Bash(gh pr *), Read(.mex/review/**), Edit(.mex/review/**)
---

Explain the change described by `$ARGUMENTS` from several aspects and show the result in the mex web UI. The UI is the output of this skill; keep your chat messages to one or two lines.

The `mex` CLI is `${CLAUDE_PLUGIN_ROOT}/bin/mex`. Run it from the root of the project being reviewed.

## 1. Get the diff into a review directory

If `$ARGUMENTS` starts with `rerun`, skip to step 2 with:

```
${CLAUDE_PLUGIN_ROOT}/bin/mex start --reuse
```

Otherwise turn the request into a `git diff` and pipe it into `mex start` with a short human subject:

| request | command | subject |
|---|---|---|
| uncommitted changes, my changes, working tree | `git diff HEAD` | `uncommitted changes` |
| staged changes | `git diff --cached` | `staged changes` |
| this branch | `git diff <base>...HEAD` where `<base>` is `main` if `git rev-parse --verify main` succeeds, else `master` | `branch <name> vs <base>` |
| last N commits | `git diff HEAD~N` | `last N commits` |
| commit X | `git diff X~1 X` | `commit X: <first line of its message>` |
| this PR, PR N | `gh pr diff [N]` | `PR #N: <title>` (from `gh pr view [N] --json number,title`) |
| anything else that is a valid `git diff` argument | `git diff <args>` | the args as typed |

```
git diff HEAD | ${CLAUDE_PLUGIN_ROOT}/bin/mex start "uncommitted changes"
```

`mex start` prints the review directory (`.mex/review`), the prompt file it copied there, and the exact list of aspect files to write. It fails on an empty diff; in that case tell the user there is nothing to review and stop. Untracked files are not part of `git diff`; if `git status --short` lists `??` entries, mention that in your final message.

## 2. Open the UI

```
${CLAUDE_PLUGIN_ROOT}/bin/mex serve
```

This starts the server in the background (or reuses a running one) and opens the browser. The page shows aspects as soon as their files exist, so do this before writing them.

## 3. Write the aspects

Read `.mex/review/aspects.md`. It is the prompt: the text before the first `##` is the rules and the output format, every `##` is one aspect to write. Read `.mex/review/diff.patch`. Read the source files around the change when you need them to understand it, but explain the change, not the files.

Write the aspect files into `.mex/review/aspects/` with the exact names `mex start` printed, in order, one file at a time, so the reviewer can start reading while you write the rest. For `rerun <aspect>` write only the matching file (match by its number or by words of its question); for plain `rerun` write all of them.

Format reminders (the full rules are in `aspects.md`):
- `# <question>` first, then the summary, then a line with `---`, then the details.
- `@diff path:from-to` on its own line embeds that part of the diff. Line numbers are new-file numbers: take them from the hunk headers `@@ -old,len +new,len @@` and count from `new`. Every range you reference must contain changed lines; the UI shows a red placeholder for a reference that matches nothing.

## 4. Finish

Reply with the URL printed by `mex serve` and one line on what to do next: `/mex rerun` regenerates everything with the current `aspects.md`, `/mex rerun <aspect>` regenerates one aspect. Do not repeat the content of the aspects in the chat.
