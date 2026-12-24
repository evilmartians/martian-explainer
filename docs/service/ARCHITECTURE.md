# The new architecture of mex

Mex becomes one shared package and two hosts: the local tool and the GitHub App. This document explains [what they share](#what-they-share), [the local host](#local-mex) and [the GitHub App host](#the-github-app).

It describes the target, not the code as it is today; for that see [docs/ARCHITECTURE.md](../ARCHITECTURE.md). The decisions behind it are in [SERVICE.md](SERVICE.md). Details that were not decided there are marked _(proposed)_, and all names in code samples are proposals.

```
 public repository                              private repository
┌─ local host ───────────────────┐             ┌─ GitHub App host ──────────────┐
│ CLI, files, agent CLIs         │             │ webhooks, login, Postgres,     │
│                                │             │ mirrors, agent loop            │
└───────────────┬────────────────┘             └───────────────┬────────────────┘
                │        storage · code · agent · identity     │
                ▼                                              ▼
┌─ mex package (public repository, versioned) ─────────────────────────────────┐
│   ui  ───── HTTP API ─────▶  engine  ───────────▶  core                      │
└──────────────────────────────────────────────────────────────────────────────┘
```

The two hosts never talk to each other.

# What they share

## The parts

| Part | What it does | What it must not do |
| --- | --- | --- |
| `src/core/` | Parses diffs, anchors and the aspect format; defines the data types; renders and sanitizes Markdown | Touch the disk, git, the network or a process |
| `src/engine/` | Runs reviews: rounds, jobs, comments, slices, finishing; serves the HTTP API | Know which host it runs in |
| `src/ui/` | Shows the pages, for one person or many | Call anything but the engine's API |

Dependencies point one way: a host uses `engine` and `ui`, and `engine` uses `core`. `ui` imports only types and pure functions from `core`. Nothing in the package imports a host.

## The words

- **Review:** everything about one change: a branch, uncommitted work, a PR.
- **Round:** one pass over the change, at a fixed pair of commits. A later round covers only what changed since the one before it.
- **Page:** a text about the round: an aspect or a slice.
- **Thread:** a conversation attached to a place in a round. It stays in that round.
- **Job:** a text somebody has to write: an aspect, a slice or an answer.
- **Actor:** whoever does something: a person or the agent.

## What a host supplies

```ts
interface Host {
  store: Store;       // where reviews are kept
  code: CodeAccess;   // the reviewed code
  agent: AgentRunner; // who writes the texts
  identity: Identity; // who is asking, and what they may do
}
```

| | Local host | GitHub App host |
| --- | --- | --- |
| `Store` | Files in `.mex/reviews` | Postgres |
| `CodeAccess` | The project folder and its git | A git mirror, always at a commit |
| `AgentRunner` | Headless sessions of the user's agent CLI | Our loop against the Anthropic API |
| `Identity` | One user who may do everything | GitHub login and repository permissions |

**`Store`** saves rounds, pages, threads, viewed marks and jobs. A change to a review is one transaction, so two people commenting at once cannot overwrite each other.

**`CodeAccess`** gives the diff between two commits, a file or an image at a commit, a search, and the decisions logged for the change, which only the local host has. Both hosts need the same git work (merge bases, carrying a round over a rebase, pinning commits), so those functions live in `src/engine/git/` _(proposed)_ and each host points them at its own repository.

**`AgentRunner`** opens a session: `ask` sends a message and streams the reply, `stop` ends it. This is today's `OpenSession` from `src/server/session.ts`, with one change: a session gets a round to read, not a folder.

**`Identity`** turns a request into an actor and answers whether that actor may read, comment, start a round or finish. The engine asks before every operation, also in local mex, where the answer is always yes.

The engine also reports what happened: a round started, a job failed, a reviewer finished. Each host reacts in its own way. On "finished", for example, the local host wakes the terminal agent, and the GitHub App host submits a PR review.

## Jobs

Aspects, slices and answers are all jobs, with one life cycle:

```
            ┌────────────── retry ──────────────┐
            ▼                                   │
queued ──▶ running ──▶ checked ──▶ done       failed
              │            │                    ▲
              │            └── breaks format ───┤
              └── error or silence ────────────┘
```

- **Streaming:** while a job runs, its text so far and its current activity ("Reading src/a.ts") go to the page.
- **Checking:** an aspect must pass `checkAspect` before it is saved. The writer gets the problems back and may correct them before the job counts as failed _(proposed)_.
- **Failing:** the page shows the reason and a "Retry" button. No job is handed to another agent.
- **Silence is a result:** an answer job may end with "no answer needed". The thread then does not count as waiting.
- **Written outside:** a job can be done by somebody the engine does not run. It is listed as pending until its text is handed in through the API. The local terminal agent writes aspects this way.

Answers to different threads run side by side, up to a limit of the host. Within one thread they run in order. In a grill they run one by one: an answer there may change the other questions.

The runner is `src/engine/jobs.ts`. Jobs are only in memory: what is missing is known from what is saved, so after a restart the jobs are started again. In local mex aspects are always written outside, and handed in through the runner (`handIn`), which checks them the same way.

## State

The engine keeps nothing in memory that it could not lose. The store holds the truth; memory holds only caches, such as highlighted files. This is what lets the GitHub App run its web server and worker as separate processes, and lets local mex restart without losing a comment.

Today `Comments` keeps the threads and the queue for the terminal agent in memory and writes the threads out; the answers are the job runner's. That class is split into threads (in the store) and events for the terminal agent (the local host).

## The HTTP API

The app serves many reviews from one server, so the review is part of every address. In local mex, where each review has a server of its own, the addresses are the same _(proposed)_:

| Address | Purpose |
| --- | --- |
| `GET /api/reviews/:review` | The review and a round of it: pages, diff, rounds |
| `GET /api/reviews/:review/updates` | Live updates (WebSocket) |
| `…/threads`, `…/threads/:id/messages` | Read, start and continue threads |
| `…/jobs`, `…/jobs/:id/retry`, `…/jobs/:id/result` | Ask for a slice, retry, hand in a text from outside |
| `…/viewed` | The viewed marks of the current actor |
| `…/rounds` | Start the next round |
| `…/finish` | Finish a round, with a note and, in the app, a verdict |
| `…/source`, `…/file`, `…/blob`, `…/media` | Code, images and screenshots |

The engine provides this as a request handler. The host owns the actual server and may add routes of its own, such as login or webhooks.

## The UI

Both hosts serve the same UI. It learns from the API what the actor may do and what the host offers, and shows only that:

| | Local mex | GitHub App |
| --- | --- | --- |
| Names and avatars on comments | No | Yes |
| "Finish review" | A note | A note and a verdict |
| "Review new changes" | No, run `/mex` again | Yes |
| State of the terminal agent | Yes | No |
| Decisions tab | Yes | No |
| Grill | Yes | No |

## Untrusted text

All Markdown, whoever wrote it, is sanitized in `core` before it becomes HTML. The PR, the comments and the model's output can all carry hostile text. Local mex needs this too, because it reviews other people's PRs.

## The package

The package is public and versioned, and exports `core`, `engine` and `ui`. The app pins a version. A change to `Host` or to the API is a breaking change for the app, so it gets a new major version _(proposed)_. The local host is not part of the package.

# Local mex

```
 your terminal                      one server per review                 browser
┌──────────────────┐   HTTP   ┌──────────────────────────────┐   HTTP   ┌─────────┐
│ your agent       │ ───────▶ │ engine + local host          │ ◀──────▶ │   ui    │
│  └ mex CLI       │ ◀─────── │                              │  updates └─────────┘
└──────────────────┘ mex wait └──┬────────────┬───────────┬──┘
                                 ▼            ▼           ▼
                          .mex/reviews   project's    headless sessions
                                         git, files   of your agent CLI
```

## Parts

`src/hosts/local/` holds _(proposed)_:

- `cli/`: the `mex` commands. They find the server, start it when there is none, and call its API. They write no files of a review themselves.
- `store/`: the files under `.mex/reviews`. The server is their only writer.
- `code/`: the project folder, snapshots of uncommitted work, and the rule that ignored files are never shown.
- `agents/`: the adapters for Claude, Codex, Pi, OpenCode and Oh My Pi.
- `terminal/`: events for the terminal agent, and watching whether it is still there.

Every review and every grill has a server of its own, which knows no other. The engine must still allow many reviews in one process, because the app needs that: everything that belongs to a review is in its `OpenReview` object, and a test runs two of them side by side.

## Who writes what

| Text | Writer |
| --- | --- |
| Aspects | Your terminal agent, which knows why the code is as it is and can take screenshots |
| Names of the slices | Your terminal agent |
| Slices and answers | Headless read-only sessions that the server runs |
| Changes to the code | Your terminal agent, after "Finish review" |

## A review, step by step

1. `/mex` makes the agent run `mex start`. The CLI starts the server if needed, and the server makes the round and lists its aspects as jobs to be written outside.
2. The browser opens on the diff.
3. The agent writes the aspects one by one. `mex aspect` hands each to the server, which checks it and either saves it or returns the problems.
4. Meanwhile you comment. Headless sessions answer, and the answers stream into the threads.
5. The agent runs `mex wait` and ends its turn. The command waits until there is something for the agent, so an open review costs no model turns.
6. You press "Finish review". `mex wait` prints the final note and exits, which wakes the agent, and it makes the changes.
7. Running `/mex` again starts a round with what has changed since.

Waking up on exit works in Claude Code through background commands. In Codex `mex wait` returns at once and the server wakes the session with a message (`codex queue`). The other agents stay with the command for as long as their shell allows, and run it again if it was cut off.

## How long the server lives

Finishing a review does not stop its server, so the page still works and the agent can ask for the final note again. The agent no longer runs `mex stop` after "Finish review"; the command stays for stopping the server by hand.

The server stops itself after 30 minutes in which all of this is true:

- the review is finished, or no page of it is open. A tab left open on a finished review does not count;
- no agent is connected through `mex wait`;
- no job is running.

It keeps its port in the review's folder and takes the same one again when it is free, so open pages reconnect after a restart. Starting takes a lock, so two commands run at once do not start two servers for one review.

With a fixed port (`MEX_PORT` in a dev container) reviews take turns: a new review takes the port over once the agent has the finished one before it, and is refused until then.

### When the CLI and the server are different versions

Versions are compared by exact build, commit included, because builds of the plugin can differ under one version number. There is no compatibility between builds:

- `mex start` and `mex serve` replace the review's server if it is of any other build. The servers of other reviews go on as they are. Jobs that were running start again.
- Every other command fails and says "mex was updated, restart your agent session". This includes a `mex wait` that lost its connection because the server was replaced.

Only starting or opening a review replaces a server, so an agent session that still uses an old build cannot fight with a new one in the background. The price is that updating mex in the middle of a review interrupts it: the old agent session has to be restarted, and if the storage format changed, the review starts over.

## When something breaks

| What happens | Result |
| --- | --- |
| A headless session fails | The thread or slice shows the error and "Retry" |
| The terminal agent stops while writing | The page says which aspects are missing; `/mex rerun` writes them |
| The terminal is closed before the review is finished | The final note is saved, and the next `/mex` picks it up |
| The server dies | The next `mex` command starts it again; nothing saved is lost |
| The server was stopped, or had nothing to do for 30 minutes | `mex start` or `mex serve` starts it again; other commands say that it is not running |
| Mex is updated during a review | The next `mex start` or `mex serve` replaces the server; the old agent session has to be restarted |
| A review has a format that this version cannot read | Mex says so and starts over; old files stay on disk |

## Decisions

The breadcrumbs plugin keeps logging to `.mex/breadcrumbs/`, and the Decisions tab reads it from there. Publishing them to a PR is a [future plan](PR-DECISIONS.md).

# The GitHub App

```
  GitHub                         one image, two processes
┌──────────┐ webhooks  ┌──────────────────┐          ┌──────────────────┐
│ PRs      │ ────────▶ │ web              │          │ worker           │
│ checks   │           │ engine API, ui,  │          │ job runner,      │ ──▶ Anthropic API
│ reviews  │ ◀──────── │ login, settings  │          │ agent loop       │     (organization's key)
└──────────┘           └────────┬─────────┘          └───┬──────────┬───┘
     ▲                          ▼                        ▼          ▼
     │                 ┌──────────────────────────────────┐   ┌─────────────┐
     │                 │ Postgres: reviews, jobs, events  │   │ git mirrors │
     │                 └──────────────────────────────────┘   └──────┬──────┘
     └──────────────────────────── fetch ────────────────────────────┘
```

One Docker Compose file runs the web server, the worker, Postgres and the volume with the mirrors. It is the same on premise and when hosted by Evil Martians. The web server reads files and images from the mirrors too.

## Parts

In the private repository _(proposed)_:

- `github/`: webhooks, checks, comments, PR reviews and access tokens.
- `auth/`: GitHub login and permissions.
- `store/`: the Postgres store and the job queue.
- `mirrors/`: one bare mirror for each repository.
- `agent/`: the loop and its tools.
- `settings/`: the page with the organization's API key.

## Who writes what

| Text | Writer |
| --- | --- |
| Aspects, slices and their names, answers | Our agent loop in the worker |
| Comments, final notes, verdicts | People, under their GitHub names |
| Changes to the code | Nobody: the app never writes to a repository |

## A review, step by step

1. **A PR becomes ready.** GitHub sends a webhook. The web server verifies its signature, saves a "start round" task and answers at once. For a fork or a bot, this waits for a `/mex` comment by someone with write access.
2. **The round is made.** The worker updates the mirror and computes the diff. The "mex" check shows "in progress".
3. **The pages are written.** Each aspect is a job, and many run in parallel. A separate job names the slices _(proposed)_, and each slice is then a job of its own.
4. **The review is ready.** The check gets the link, and a comment with the link appears on the PR.
5. **People discuss it.** Every comment is saved and becomes an answer job. The agent answers or stays silent.
6. **Someone finishes.** The app submits a GitHub review in their name, for the commit of their round.
7. **New commits arrive.** The page says that the PR has moved on, and the new commit gets a neutral check. "Review new changes", open to anyone who can comment, starts the next round.

## Web and worker

The two share no memory; they meet in Postgres _(proposed)_:

- **Jobs** are rows. A worker takes one, renews its claim while it works, and another worker may take it over when the claim runs out.
- **Live updates** use Postgres notifications. They carry only ids, because they are limited in size; the text being written is saved in the job's row, and the web server reads it from there.

More workers can be added without changing anything else. They all need the volume with the mirrors, so at first everything runs on one machine.

## The agent loop

The loop sends the instructions, the round and the question to the Anthropic API. When the model asks for a tool, our code runs it, adds the result and continues, until there is a text or a limit on steps is reached.

| Tool | What it does |
| --- | --- |
| `read` | Shows a file, or lines of it |
| `search` | Finds a pattern in the code |
| `list` | Lists files |

The tools ask git for the content of one repository at one commit. There is no checked-out copy, so there are no links to follow out of the repository and no other files to reach. The repository and commit come from the job; the model cannot name others.

A PR of any size is reviewed. When the diff is too large for one message, the model gets a list of the changed files and reads their diffs with a fourth tool, `diff` _(proposed)_.

The conversation is saved after each answer, so a follow-up can continue it in any worker.

## Access

- **People** log in with GitHub. On a private repository, whoever can read it may open and comment; on a public one, only people with write access.
- **Every request is checked,** including live updates, code, images and pages. GitHub's answer is remembered for a short time _(proposed)_, so losing access takes effect soon, not instantly.
- **Organizations** are kept apart in the code: every row belongs to an organization, and the store takes the organization with every call. Row-level security in Postgres can be a second barrier _(proposed)_.

## Secrets

| Secret | Used by | Purpose |
| --- | --- | --- |
| The app's private key | Web, worker | Get short-lived access tokens for an installation |
| Webhook secret | Web | Verify that a webhook is from GitHub |
| Installation tokens | Web, worker | Fetch code, write checks and comments |
| A person's authorization | Web | Submit a PR review in their name |
| The organization's API key | Worker | Call the model |

The API keys and people's authorizations are encrypted in the database _(proposed)_. The model never sees any of these: they are neither in its messages nor within reach of its tools.

A hostile PR can therefore at worst make the agent write a misleading text. The prompts come from the base branch, so a PR cannot rewrite them.

## What the app needs on GitHub

| Permission _(proposed)_ | Why |
| --- | --- |
| Contents: read | Fetch the code |
| Pull requests: write | Comments and PR reviews |
| Checks: write | The "mex" check |
| Members: read | Recognize the owners of an organization; a personal account has one owner, the account itself |

## When something breaks

| What happens | Result |
| --- | --- |
| No API key, or it is rejected | The check says so and points to the settings page; it does not count as failed |
| A job fails | The page shows the error and "Retry" |
| A worker stops | Another one, or the same after a restart, takes over its jobs |
| GitHub sends a webhook twice | It is recognized by its delivery id and ignored _(proposed)_ |
| A force-push removes a round's commit | The mirror keeps it, because each round pins its commits |
| The app is uninstalled | The organization's reviews and mirrors are deleted |

## Later: running the PR's code

Screenshots and test runs come with a separate service, the runner. It starts a throwaway container or microVM for each job, holds no secrets, and returns images and results that are attached to the review. Nothing above changes: to the engine it is one more kind of job.

# Where today's code goes

| Today | Becomes |
| --- | --- |
| `src/core/` | Stays: it has no disk or git access any more, and a test keeps it so |
| `src/engine/git/git.ts` | Stays; snapshots of uncommitted work go to the local host |
| `src/hosts/local/store/`, `src/hosts/local/code/` | Stay; the rules in them go to `src/engine/` together with the `Store` interface: how a round is made (`startReview.ts`), how its parts become the review that is shown (`loadRound`), and when slices may be named and how they are numbered (`nameSlices`) |
| `src/server/index.ts` | The request handler goes to `src/engine/`, the server process to the local host |
| `src/server/comments.ts` | Threads and jobs in `src/engine/`, the terminal agent's events in the local host |
| `src/engine/jobs.ts` | Stays; what `src/server/answerer.ts` and `src/server/explainer.ts` ask of a session goes to `src/engine/` too |
| `src/server/*Session.ts`, `src/server/agentWatch.ts` | The local host |
| `src/cli/index.ts`, `src/cli/grill.ts` | The local host, as clients of the API |
| `src/cli/breadcrumbs.ts` and its plugin | Stays a plugin of its own |
| Grill: `src/core/grill/`, `src/server/grill/`, `src/ui/grill/` | Beside the review in each part, turned on by the local host |
| `src/ui/` | `src/ui/` |
