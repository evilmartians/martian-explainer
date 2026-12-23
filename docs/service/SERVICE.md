# Mex as a service: decisions

_As of 2026-12-22._

## Summary

Mex becomes one engine with two hosts: the local tool, and a GitHub App where several people review a PR together. The two are separate ways of using mex. They share code, but no review, comment or decision log moves between them.

- **Local mex comes first.** It is restructured and released in steps, then the app is built on the same code.
- **The app reviews PRs by itself.** It runs Claude on the organization's own Anthropic API key and never executes code from a PR.
- **Discussion stays in mex.** GitHub gets a check, a comment with the link, and a PR review from each person who finishes.
- **It is built as if anyone can install it.** The same containers run on premise or hosted by Evil Martians; how it is distributed is decided later.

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

- **One server per review or grill,** with the review in the URL, as in the app. A crash, an update of mex or `mex stop` affects that review alone. One server for all reviews of a project was built first and dropped: nobody needs the local reviews in one place, and what the app reuses does not depend on it.
- **Finishing a review does not stop the server.** It stops after 30 minutes in which the review is finished or has no page open, no agent waits and no job runs. `mex stop` is only for stopping it by hand.
- **No compatibility between versions of the CLI and the server.** `mex start` and `mex serve` replace a server of another build; every other command fails and asks to restart the agent session.
- **The server is the only writer.** CLI commands go through its API; `mex aspect` hands in a finished job instead of writing a file.
- **One job runner.** Aspects, slices and answers share streaming, retry and failure handling.
- **Failed answers get a "Retry" button.** The thread shows the error. The terminal agent no longer answers in its place.
- **`mex wait` stops polling.** It ends only on "Finish review", or on "Find more questions" in a grill, so an open review costs no model turns.
- **A closed terminal loses nothing.** The final note stays saved, and running `/mex` again can pick it up.
- **No compatibility with old reviews.** The storage format may change between releases, without conversion. Mex should recognize a review it cannot read and say so.

In Claude Code, `mex wait` runs as a background command that wakes the agent when it exits. Codex does not wake for that, so there the agent ends its turn and the server puts a message into its session with `codex queue`. The other agents stay with the command: Pi's shell has no time limit, so one call is enough; for OpenCode and Oh My Pi nothing certain was found (December 2026), so they are told to wait as long as their shell allows and run the command again if it was cut off.

## The GitHub App

### Starting a review

- A review starts by itself when a PR is opened as ready or leaves draft.
- PRs from forks and bots wait until someone with write access comments `/mex`. Bots are recognized by GitHub's `user.type`; automation under an ordinary account is not, and gets automatic reviews.
- The app writes the aspects and both kinds of slices: those the agent names, and those people ask for with "+".
- There is no size limit: every PR is reviewed. On a very large one the agent reads the parts it needs, so cost and quality are harder to predict.
- The prompts, such as `.mex/aspects.md`, come from the base branch, so a PR cannot change the instructions of its own reviewer. New prompts take effect once they are merged.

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

- A push starts nothing. The page says that the PR has moved on, and "Review new changes" starts the next round. Anyone who can comment can press it.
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
- **Settings:** one page for the owners of the GitHub organization, with one field for the API key. On a personal account, its owner enters the key. Repositories are chosen on GitHub at installation.
- **Retention:** reviews stay until the organization deletes them or uninstalls the app. A mirror is deleted when the app loses access to its repository.
- **Untrusted text:** model output and comments are sanitized before they are shown, in `core`, as in local mex.

## Out of scope for the first version

- Screenshots and test runs. They come later through a runner of our own: a separate service with a throwaway container or microVM per job, where the agent controls what is captured.
- Copying or syncing comments with GitHub.
- Notifications about comments and replies, including thread counts on the PR.
- Resolved threads, and carrying threads over to a new round.
- Agents other than Claude in the app.
- Saving tokens in the app.
- A switch for automatic reviews per repository.
- A Decisions tab in the app. Decision logs stay on the author's machine; [PR-DECISIONS.md](PR-DECISIONS.md) is the plan for publishing them to a PR later.
- Grill in the app. It stays in local mex; its code is in the shared package, so the app can add it later.

## Order of work

Decided: local mex ships first, in several releases, and the app follows on the same code. The steps inside each part are a proposal.

### Local mex

Done in December 2026, not released yet:

1. Sanitize rendered HTML and make the server of a review the only writer of its files, with the CLI going through its API. The steps are in [LOCAL-SERVER.md](LOCAL-SERVER.md).
2. Separate `core` from disk and git.
3. Put aspects, slices and answers on one job runner, with "Retry".
4. Replace the polling in `mex wait`.

### GitHub App

1. Run our agent loop against the real API on a few PRs. Its prompt and tools are [already checked](#check-of-the-agents-prompt-and-tools); the loop itself is not.
2. Publish `core`, `engine` and `ui` as a versioned package, so the app can depend on a version of it.
3. Build the thin path: webhook, worker, aspects, a read-only page behind GitHub login, the check and the comment.
4. Add comments, streamed answers and finishing with a GitHub review.
5. Add new rounds, then slices.

## Check of the agent's prompt and tools

Done in December 2026, before building anything: can an agent with only `read`, `search`, `list` and `diff` over a git mirror explain a PR as well as Claude Code with a checkout? Three merged PRs of this repository (#38, #40, #48) were each reviewed once by both, with the same model (Opus 5.6, medium effort) and the same aspect prompts. Two blind judges with swapped labels checked each pair against the code.

| | Claude Code | Our prompt and tools |
| --- | --- | --- |
| Judged better, of six verdicts | 1 | 5 |
| False or misleading claims | 15 of 235 checked | 15 of 255 checked |
| Texts that broke the format | 0 of 27 | 0 of 27 |
| Time for a PR | 2.6–3.1 min | 2.8–4.2 min |
| Estimated API cost for a PR | $0.90–1.27 | $1.29–2.13 |

**Result:** go on with our own loop and these four tools.

What it does not show:

- Our loop was not part of it: both sides ran in Claude Code, ours limited to our prompt and tools. The loop has only run against a stub of the API.
- It is one run for each PR, in one fairly small TypeScript repository, and the judges are the same model as the writers. Large repositories and other languages are still to be tried.
- The prompt and the tools changed together, so the gain may come from the prompt.
- Answering comments, very long reviews, API failures and hostile text in a PR were not tried.

If our loop disappoints, Claude Code limited to these tools is a fallback that is known to work, behind the same interface.
