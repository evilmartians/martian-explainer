# Evals

Shows how a build of mex behaves on real work. An agent implements a task in an app once, and the result is kept as a snapshot; then mex reviews that same snapshot as many times as you like.

You need Docker and credentials for Claude Code: `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or `ANTHROPIC_API_KEY`. With both set, the token is used.

```
pnpm evals record mex-helpdesk ui-feature --model opus   # implement the task, save a snapshot
pnpm evals list
pnpm evals run mex-helpdesk-ui-feature                   # review its newest snapshot with this checkout of mex
```

`record` ends with what the agent said about its work: decide from it whether to keep the snapshot or record again. `run` opens the live review and lasts until you press "Finish review" or Ctrl+C. While a review is open its agent keeps waiting for you, which uses some tokens.

A recording is refused when the credentials it ran with turn up in it as plain text, in the files, the session or anything git has stored. Encoded or compressed copies are not found.

## Comparing

Start `run` once for each version, in terminals of their own; the runs do not share anything. What was chosen is in the title of the review.

```
pnpm evals run mex-helpdesk --mex main            # a branch or a commit
pnpm evals run mex-helpdesk --mex ../dark-mode    # another checkout, with its uncommitted changes
pnpm evals run mex-helpdesk --model sonnet --effort low
pnpm evals run mex-helpdesk --aspects my-aspects.md
pnpm evals run mex-helpdesk --fresh-session       # a reviewer that does not remember implementing the task
```

Without options it is this checkout with its uncommitted changes, Claude Code's default model, and the session that implemented the task. Two runs with the same options differ too, so one pair of reviews does not show which version is better.

## Apps

An app is any git repository you have cloned. `record` looks for it next to the mex repository, in a directory with the app's name; `--dir <path>` says it is somewhere else. Nothing is downloaded, and the clone is never changed.

The recording starts from the checked-out commit and takes the history of its branch along, so the reviewing agent can look at it. Uncommitted and ignored files, other branches and tags are left out. Everything else in that history ends up in the snapshot: check that it may be shared.

`mex-helpdesk` is a small support desk made for this. Its repository has no remote for now, so only snapshots of it can be passed on.

What the evals know about an app is in `apps/<app>/`, not in its repository:

- `app.json` - `install`, a command run before the agent starts (may be empty), and `start`, kept for reference
- `tasks/<task>.md` - the prompts; a task belongs to the app whose directory it is in
- `Dockerfile`, optional - for an app that needs more than Node and Chromium. It starts with `FROM mex-evals`, cannot copy files from here, and ends with `USER pwuser`. It is saved in the snapshot, so a run builds the same environment.

To add an app, make that directory. Only `/work/app` is saved, so an app's database has to keep its files there, and whatever was running has to be started again in a review.

## What is where

- `snapshots/<app>-<task>-<model>-<time>/` (not in git) - `files.tar.gz` with the repository, uncommitted changes and `.mex/breadcrumbs/` included, and the agent's session; `snapshot.json` with what it was made from and what the agent said about it
- `results/<snapshot>--<time>-<id>/` (not in git) - `reviews/` (what mex keeps in `.mex/reviews/`), `agent.jsonl` and `agent.err` (the reviewing session), `mex/` (the build that was used), `run.json`

Both commands work in a container from `Dockerfile`, with the app always at `/work/app`: the recorded session refers to files by that path. Changing it, or the user's home, makes the existing snapshots unusable. A change to an app, to a task or to the breadcrumbs plugin only shows in snapshots recorded after it.
