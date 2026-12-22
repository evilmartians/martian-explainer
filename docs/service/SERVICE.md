# Mex as a service: decisions

_As of 2026-12-22._

## Summary

Mex becomes one engine with two hosts: the local tool, and a GitHub App where several people review a PR together. The two are separate ways of using mex. They share code, but do not talk to each other. An author can publish decisions to a PR, where both can read them.

- **Local mex comes first.** It is restructured and released in steps, then the app is built on the released engine.
- **The app reviews PRs by itself.** It runs Claude on the organization's own Anthropic API key and never executes code from a PR.
- **Discussion stays in mex.** GitHub gets a check, a comment with the link, and a PR review from each person who finishes.
- **It is built as if anyone can install it.** The same containers run on premise or hosted by Evil Martians; how it is distributed is decided later.

## Still to decide

These gaps were found while writing the decisions down and were not discussed. Each has a suggested default.

| Gap | Suggested default |
| --- | --- |
| Who can press "Review new changes"? | Anyone who can comment in the review |
| Who enters the API key for a repository in a personal account? | The account's owner |
| Which version of `.mex/aspects.md` does the app use? | The base branch's, so a PR cannot change its own reviewer's instructions |
| What about a PR too large to review automatically? | A size limit; the check says so and offers to start the review anyway |
| Does the app include grill? | No, it stays in local mex |

## Architecture

Everything that makes a review a review lives in one shared package. A host adds only what differs between a laptop and a service. [ARCHITECTURE.md](ARCHITECTURE.md) describes the parts in detail.

```
┌─ Local host ─────────────────────┐   ┌─ GitHub App host ────────────────┐
│ public repository, first         │   │ private repository, second       │
│ CLI and skill, project folder    │   │ webhooks, login, settings page   │
│ one user, reviews kept as files  │   │ many users, reviews in Postgres  │
│ your agent: aspects and fixes    │   │ our agent loop: aspects          │
└────────────────┬─────────────────┘   └────────────────┬─────────────────┘
                 │ storage, code access, agent, identity│
                 ▼                                      ▼
┌─ mex package: public, versioned, the same for both hosts ───────────────┐
│ ui       pages, diffs, comments                                         │
│ engine   rounds, jobs, comments, HTTP API                               │
│ core     formats, diff, anchors, threads; no disk or git access         │
└─────────────────────────────────────────────────────────────────────────┘
```

Each host supplies four things:

| The engine needs | Local host | GitHub App host |
| --- | --- | --- |
| Storage | Files in `.mex/reviews` | Postgres, with all data tied to an organization |
| Code access | The project folder and its git | A mirror of each repository |
| Agent | Your terminal agent for aspects, headless CLI sessions for slices and answers | Our own loop against the Anthropic API for all three |
| Identity | One user with full access | GitHub login and repository permissions |

In this repository that is `src/core/`, `src/engine/`, `src/ui/` and `src/hosts/local/`.

The app's code stays in a private repository for now. This keeps the choice of distribution open, because code published under MIT cannot be taken back. The price is a versioned interface between two repositories.

## Local mex: what changes

The agent in your terminal keeps writing the aspects, with everything it knows and its own screenshots. What changes is the structure around it.

- **One server per project.** It serves all reviews, with the review in the URL. Today each review has its own server.
- **The server is the only writer.** CLI commands go through its API; `mex aspect` hands in a finished job instead of writing a file.
- **One job runner.** Aspects, slices and answers share streaming, retry and failure handling.
- **Failed answers get a "Retry" button.** The thread shows the error. The terminal agent no longer answers in its place.
- **`mex wait` stops polling.** It returns every 50 seconds today, and each return costs a model turn. It will end only on "Finish review", or on "Find more questions" in a grill.
- **A closed terminal loses nothing.** The final note stays saved, and running `/mex` again can pick it up.
- **No compatibility with old reviews.** The storage format may change between releases, without conversion. Mex should recognize a review it cannot read and say so.

In Claude Code, `mex wait` runs as a background command that wakes the agent when it exits. Whether Codex, Pi, OpenCode and Oh My Pi can do the same is still to be checked; where they cannot, it blocks for as long as their shell allows.

## Decisions on a PR

Decision logs stay on the author's machine and out of git. The author can publish the log of a branch to its PR as a [pull request artifact](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts), a GitHub feature in public preview since 2026-12-15.

- **Publishing is explicit.** The author runs `breadcrumbs publish`, or accepts when the agent offers it on creating a PR. Either way, mex shows what will be published and asks for confirmation.
- **One artifact, `mex-decisions`.** It is Markdown: a readable list of decisions, and the same entries as JSON in a hidden comment. Session ids are left out. Publishing again updates it.
- **It is not linked to a commit.** GitHub lists only artifacts for the latest commit by default, so a linked log would disappear after a push.
- **The app shows it in the Decisions tab**, with the name of who published it. Without an artifact there is no tab.
- **Local mex reads it too**, so `/mex PR 12` can show a colleague's decisions.
- **It is untrusted text.** The app and local mex sanitize it like any other text from a PR.

Known limits:

- Assume that anyone who can read the PR can read its decisions; GitHub does not document this. Earlier versions are kept, so removing something fully means deleting the artifact.
- Publishing needs write access to the repository, so expect no decisions on PRs from outside forks.
- The preview may change, each person enables the tab for themselves, and the docs list only GitHub.com, not Enterprise Server. The format of the log therefore must not depend on artifacts.

To test on a throwaway PR before building: the size limit, who can see an artifact, and reading it as a GitHub App.

## The GitHub App

### Starting a review

- A review starts by itself when a PR is opened as ready or leaves draft.
- PRs from forks and bots wait until someone with write access comments `/mex`. Bots are recognized by GitHub's `user.type`; automation under an ordinary account is not, and gets automatic reviews.
- The app writes the aspects and both kinds of slices: those the agent names, and those people ask for with "+".

### Access

| Repository | Who can open a review and comment |
| --- | --- |
| Private | Anyone who can read the repository on GitHub |
| Public | Only people with write access |

The author of a PR from a fork of a public repository therefore cannot open its review. They get feedback through the GitHub reviews.

### Discussion

- There is one button for comments and no mention to call the agent. The agent reads every comment and stays silent when people are clearly talking to each other; in doubt, it answers.
- "No answer needed" is a valid result, and such a thread does not count as waiting.
- Threads have no resolved state and stay in the round they were made in.

### New commits

- A push starts nothing. The page says that the PR has moved on, and "Review new changes" starts the next round.
- The earlier round then takes no new comments, for anyone. The new round's text covers how its comments were addressed.
- People can still finish the earlier round. Their verdict goes to GitHub for the commit they read.

### Finishing

- "Finish review" offers "Approve", "Comment" and "Request changes", and submits a GitHub review as the reviewer. PR authors can only comment on their own PR, as on GitHub.
- The draft of the final note holds only the changes this reviewer asked for, so each requested change records who asked.

### What the PR shows

- **A "mex" check:** in progress, ready with the link, or not written and why. It never fails, so it cannot block a merge. Commits pushed after a review get a neutral check of their own.
- **A comment** with the link, once the review is ready.

### Running it

- **Setup:** one image runs as a web server and a worker, with Postgres and a disk volume for git mirrors, in one Docker Compose file.
- **Agent:** the worker runs our own loop against the Anthropic API. Many jobs run in parallel and answers are streamed.
- **Isolation:** the agent can only read, search and list files of one repository at one commit. It has no shell, no network, and no access to keys or tokens.
- **Organizations are kept apart by our own code**, not by a container each, so the file tools and access checks need thorough tests.
- **Settings:** one page for the owners of the GitHub organization, with one field for the API key. Repositories are chosen on GitHub at installation.
- **Retention:** reviews stay until the organization deletes them or uninstalls the app. A mirror is deleted when the app loses access to its repository.
- **Untrusted text:** model output and comments are sanitized before they are shown. Today mex inserts rendered Markdown into the page as it is.

## Out of scope for the first version

- Screenshots and test runs. They come later through a runner of our own: a separate service with a throwaway container or microVM per job, where the agent controls what is captured.
- Copying or syncing comments with GitHub.
- Notifications about comments and replies, including thread counts on the PR.
- Resolved threads, and carrying threads over to a new round.
- Agents other than Claude in the app.
- Saving tokens in the app.
- A switch for automatic reviews per repository.

## Order of work

Decided: local mex ships first, in several releases, and the app follows on the released engine. The steps inside each part are a proposal.

### Local mex

1. Separate `core` from disk and git, and sanitize rendered HTML.
2. Move to one server per project that is the only writer, with the CLI going through its API.
3. Put aspects, slices and answers on one job runner, with "Retry".
4. Replace the polling in `mex wait`.
5. Publish `core`, `engine` and `ui` as a versioned package.

Publishing decisions to a PR, and showing them in `/mex PR N`, does not depend on these steps and can ship at any point.

### GitHub App

1. Compare reviews from our agent loop with those of the Claude CLI on a few real PRs. This tests the main quality risk before the rest is built.
2. Build the thin path: webhook, worker, aspects, published decisions, a read-only page behind GitHub login, the check and the comment.
3. Add comments, streamed answers and finishing with a GitHub review.
4. Add new rounds, then slices.
