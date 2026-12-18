# Evals

Shows how a build of mex behaves on real work. An agent implements a task in an app once, and the result is kept as a snapshot; then mex reviews that same snapshot as many times as you like.


## Preparation

To record a session, you need 2 env variables:
```
export MEX_EVALS_SNAPSHOTS=...        # Where snapshots are kept
export CLAUDE_CODE_OAUTH_TOKEN=...    # The token from claude setup-token
```

You need Docker, pnpm, and a clone of mex. Run the commands from its root.

## Record and review

1. Sign in to Claude Code. `ANTHROPIC_API_KEY` works too; with both set, the token is used.

   ```
   claude setup-token
   export CLAUDE_CODE_OAUTH_TOKEN=<the token it printed>
   ```

2. Choose where snapshots are kept: any directory outside the mex repository, so that all your checkouts of mex use the same ones. Put the line into your shell's profile to set it once.

   ```
   mkdir -p <directory>
   export MEX_EVALS_SNAPSHOTS=<directory>
   ```

   To pass a snapshot to somebody else, give them its directory. The directory can also be a clone of a private repository that you share.

3. Record a session: an agent implements a task in a project, and the result is saved as a snapshot. The project is any git repository you have cloned, and the task is a file with the prompt.

   ```
   pnpm evals record --dir <path to the project> --task <prompt file>
   ```

   It ends with what the agent said about its work, and with the command that reviews the snapshot. Decide from the first whether to keep the snapshot or record again.

4. Review it, as many times as you like. The live review opens in the browser and lasts until you press "Finish review" or Ctrl+C. While it is open its agent keeps waiting for you, which uses some tokens.

   ```
   pnpm evals list
   pnpm evals run <snapshot>
   ```

A snapshot is named `<project>-<task>-<model>-<time>`, after the clone's directory and the prompt file. `run` also takes the beginning of a name, and then the newest match. `pnpm evals help` lists all options.

## Setting up a project

The recording works on a fresh clone of what is committed, in a container that has Node and Chromium. So a project is described by up to three things, each an option of `record`. A project that needs none of them, takes none.

| Option | What it answers | When it runs |
|---|---|---|
| `--dockerfile <file>` | What must be on the machine? | When the image is built |
| `--install <command>` | What prepares the project? | Once, before the agent |
| `--start <command>` | What must be running? | Before the agent, and again in every review |

All three are saved in the snapshot, so a review needs nothing but the snapshot.

- **`--install`** is any command line, or a script of the project: `--install "npm ci && npm run build"`. It is needed because ignored files such as `node_modules` are not in the clone. It runs in a container of its own that does not get your credentials, and only what it leaves in the project's directory is kept.
- **`--start`** is for a database or a dev server: `--start "npm run dev &"`. The command has to return, so put what goes on running in the background. Nothing keeps running in a snapshot, which is why it runs again in each review; without it the agent has to find out how to start things, every time.
- **`--dockerfile`** is for anything else the project needs installed, such as Postgres or Python. The file starts with `FROM mex-evals`, cannot copy files from your machine, and ends with `USER pwuser`.

A project with dependencies:

```
pnpm evals record --dir ~/code/shop --task add-search.md --install "npm ci" --start "npm run dev &"
```

A project with a Postgres database, whose data is kept in the project:

```
pnpm evals record --dir ~/code/shop --task add-search.md --dockerfile postgres.Dockerfile \
  --install "npm ci && initdb -D .pgdata" --start "pg_ctl -D .pgdata -w start && npm run migrate"
```

Limits:

- Only the project's directory is saved. A database has to keep its data there, in a directory that git ignores, or the data is either lost or shows up in the reviewed change.
- The install command gets no secrets, so it cannot reach a private package registry.
- Everything is one container: there are no other containers beside it, and no Docker Compose.

### The helpdesk

A small support desk made for these evals, with a database, sign-in and three ready prompts in its `tasks/`: a UI feature, a bugfix and a large feature. It needs no options.

```
git clone https://github.com/11bit/mex-helpdesk <any directory>
pnpm evals record --dir <path to the clone> --task <path to the clone>/tasks/ui-feature.md
```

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

The agent needs your credentials, and so every command it runs, the project's own code included, can read them. Record only projects you trust with them.

A recording is refused when the credentials turn up in it as plain text, in the files, the session or anything git has stored. Encoded or compressed copies are not found.

When the agent is done, everything that still runs in the container is stopped before the project is saved.

## What is where

- `$MEX_EVALS_SNAPSHOTS/<project>-<task>-<model>-<time>/` - `files.tar.gz` with the repository, uncommitted changes and `.mex/breadcrumbs/` included, and the agent's session; `snapshot.json` with what it was made from and what the agent said about it

A run keeps nothing. Its files (the review as mex stores it, the agent's log, the mex build) are in a temporary directory that is removed when the run ends, so read the review while it is open.

Both commands work in a container from `Dockerfile`, with the project always at `/work/app`: the recorded session refers to files by that path. Changing it, or the user's home, makes the existing snapshots unusable. A change to a project, to a task or to the breadcrumbs plugin only shows in snapshots recorded after it.
