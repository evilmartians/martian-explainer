# Decisions on a PR

> **Future plan.** This is not part of the first release. The first release of the GitHub App has no Decisions tab, and local mex shows decisions as it does today: only those logged in the same project folder.

The breadcrumbs plugin logs the decisions made while a change is written. The logs stay on the author's machine and out of git, so neither the GitHub App nor a colleague who reviews the PR locally can see them. This plan lets the author publish them to the PR.

[SERVICE.md](SERVICE.md) and [ARCHITECTURE.md](ARCHITECTURE.md) describe the first release.

## What it does

The author publishes the log of a branch to its PR as a [pull request artifact](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts), a GitHub feature in public preview since 2026-12-15.

- **Publishing is explicit.** The author runs `breadcrumbs publish`, or accepts when the agent offers it on creating a PR. Either way, mex shows what will be published and asks for confirmation.
- **One artifact, `mex-decisions`.** It is Markdown: a readable list of decisions, and the same entries as JSON in a hidden comment. Session ids are left out. Publishing again updates it.
- **It is not linked to a commit.** GitHub lists only artifacts for the latest commit by default, so a linked log would disappear after a push.
- **The app shows it in a Decisions tab**, with the name of who published it. Without an artifact there is no tab.
- **Local mex reads it too**, so `/mex PR 12` can show a colleague's decisions.
- **It is untrusted text.** The app and local mex sanitize it like any other text from a PR.

The two hosts still do not talk to each other: the author adds information to the PR, and both can read it there.

## What it changes in the architecture

| Part | Change |
| --- | --- |
| Breadcrumbs plugin | Gains `breadcrumbs publish` |
| Local host | Reads the artifact for a PR that somebody else wrote |
| GitHub App, worker | Reads the artifact when it makes a round, and gives the decisions to the agent with the change |
| GitHub App, UI | Shows the Decisions tab when there is an artifact |
| GitHub permissions | None: "Pull requests: write", which the app already has, covers reading artifacts |

The engine needs no new part. `CodeAccess` already tells the decisions logged for a change; in the first release only the local host has any.

## Known limits

- Assume that anyone who can read the PR can read its decisions; GitHub does not document this. Earlier versions are kept, so removing something fully means deleting the artifact.
- Publishing needs write access to the repository, so expect no decisions on PRs from outside forks.
- The preview may change, each person enables the tab for themselves, and the docs list only GitHub.com, not Enterprise Server. The format of the log therefore must not depend on artifacts.

## Before building

Test on a throwaway PR:

1. How large an artifact can be.
2. Who can see it, on private and public repositories.
3. Whether a GitHub App can read it.

It depends neither on the restructuring of local mex nor on the app, so publishing and reading in local mex can come before the app reads it.

## Considered instead

- **A separate git ref**, such as `refs/mex/decisions/<branch>`: nobody could read it on the PR without mex.
- **GitHub Actions artifacts**: they can only be uploaded from a workflow run, and the log is on the author's machine.
- **Decisions inferred by the agent**: they would present a guess as the author's reasoning.
