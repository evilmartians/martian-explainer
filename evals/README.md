# Evals

Shows how a build of mex behaves on real work. An agent implements a task in an app once, and the result is kept as a snapshot; then mex reviews that same snapshot as many times as you like.

## Record and review

You need Docker running, pnpm, and a clone of mex where `pnpm install` has been run. Run the commands from its root.

1. Choose a project: your own, or the helpdesk, a small support desk made for this. Clone it yourself, into any directory.

   ```
   git clone <helpdesk repository> <any directory>     # TODO: the link, once the helpdesk has been pushed
   ```

2. Sign in to Claude Code. `ANTHROPIC_API_KEY` works too; with both set, the token is used.

   ```
   claude setup-token
   export CLAUDE_CODE_OAUTH_TOKEN=<the token it printed>
   ```

3. Choose where snapshots are kept: any directory outside the mex repository, so that all your checkouts of mex use the same ones. Put the line into your shell's profile to set it once.

   ```
   mkdir -p <directory>
   export MEX_EVALS_SNAPSHOTS=<directory>
   ```

   To pass a snapshot to somebody else, give them its directory. The directory can also be a clone of a private repository that you share.

4. Record a session: an agent implements the task, and the result is saved as a snapshot. The task is a file with the prompt. The command is the same for every project; the helpdesk's prompts are in `evals/apps/mex-helpdesk/tasks/`.

   ```
   pnpm evals record --dir <path to the clone> --task evals/apps/mex-helpdesk/tasks/ui-feature.md
   pnpm evals record --dir <path to your project> --task my-task.md --install "npm ci"
   ```

   It ends with what the agent said about its work, and with the command that reviews the snapshot. Decide from the first whether to keep the snapshot or record again.

5. Review it, as many times as you like. The live review opens in the browser and lasts until you press "Finish review" or Ctrl+C. While it is open its agent keeps waiting for you, which uses some tokens.

   ```
   pnpm evals list
   pnpm evals run <snapshot>
   ```

A snapshot is named `<project>-<task>-<model>-<time>`, after the clone's directory and the prompt file. `run` also takes the beginning of a name, and then the newest match. `pnpm evals help` lists all options.

## Comparing

Start `run` once for each version, in terminals of their own; the runs do not share anything. What was chosen is in the title of the review.

```
pnpm evals run <snapshot> --mex main            # a branch or a commit
pnpm evals run <snapshot> --mex ../dark-mode    # another checkout, with its uncommitted changes
pnpm evals run <snapshot> --model sonnet --effort low
pnpm evals run <snapshot> --aspects my-aspects.md
pnpm evals run <snapshot> --fresh-session       # a reviewer that does not remember implementing the task
```

Without options it is this checkout with its uncommitted changes, Claude Code's default model, and the session that implemented the task. Two runs with the same options differ too, so one pair of reviews does not show which version is better.

## What a recording takes from a project

Nothing is downloaded, and your clone is never changed. The recording starts from the checked-out commit and takes the history of its branch along, so the reviewing agent can look at it. Uncommitted and ignored files, other branches and tags are left out. Everything else in that history ends up in the snapshot: check that it may be shared.

- `--install` runs before the agent starts, in a container without your credentials. Only what it leaves in the project is kept.
- `--dockerfile` is for a project that needs more than Node and Chromium. The file starts with `FROM mex-evals`, cannot copy files from here, and ends with `USER pwuser`. It is saved in the snapshot, so a run builds the same environment.
- Only the project's directory is saved, so its database has to keep its files there, and whatever was running has to be started again in a review.

The agent does need the credentials, and so every command it runs, the project's own code included, can read them. Record only projects you trust with them.

A recording is refused when the credentials turn up in it as plain text, in the files, the session or anything git has stored. Encoded or compressed copies are not found.

## What is where

- `$MEX_EVALS_SNAPSHOTS/<project>-<task>-<model>-<time>/` - `files.tar.gz` with the repository, uncommitted changes and `.mex/breadcrumbs/` included, and the agent's session; `snapshot.json` with what it was made from and what the agent said about it
- `results/<snapshot>--<time>-<id>/` (not in git) - `reviews/` (what mex keeps in `.mex/reviews/`), `agent.jsonl` and `agent.err` (the reviewing session), `mex/` (the build that was used), `run.json`

Both commands work in a container from `Dockerfile`, with the project always at `/work/app`: the recorded session refers to files by that path. Changing it, or the user's home, makes the existing snapshots unusable. A change to a project, to a task or to the breadcrumbs plugin only shows in snapshots recorded after it.
