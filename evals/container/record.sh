#!/bin/bash
# Implements a task headless and saves the result as a snapshot. Mounted:
# /work (the project, from prepare.sh), /eval/task.md, /eval/breadcrumbs (the plugin),
# /eval/out (files.tar.gz and recorded.json are written there).
set -euo pipefail
trap 'exit 130' INT TERM
cd /work/app

base=$(git rev-parse HEAD)
/eval/bin/start.sh
session=$(cat /proc/sys/kernel/random/uuid)
echo "Implementing the task..."
claude -p --session-id "$session" --plugin-dir /eval/breadcrumbs --strict-mcp-config \
  --permission-mode bypassPermissions --output-format json ${MODEL:+--model "$MODEL"} \
  < /eval/task.md > /tmp/result.json || { cat /tmp/result.json; echo "The agent failed; no snapshot was saved." >&2; exit 1; }
if [ "$(jq -r .is_error /tmp/result.json)" != false ]; then
  jq -r '.result // .subtype' /tmp/result.json
  echo "The agent failed; no snapshot was saved." >&2
  exit 1
fi
if [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$base" ]; then
  echo "The agent changed nothing; no snapshot was saved." >&2
  exit 1
fi

# Whatever is still running, the project's services or what the agent left, ends first:
# a file that changes while it is packed makes a broken snapshot.
/eval/bin/stop.sh

# The session: its transcript, and beside it what its subagents and long tool results left.
project=$(dirname "$(find ~/.claude/projects -name "$session.jsonl")")

# Snapshots are shared, so one is not saved with the credentials it was recorded with in it.
# Git compresses what it stores, so its objects are searched as git prints them: all of them,
# also those of commits that were undone.
for secret in "${CLAUDE_CODE_OAUTH_TOKEN:-}" "${ANTHROPIC_API_KEY:-}"; do
  [ -n "$secret" ] || continue
  # Counted, not `grep -q`: that stops at the first match, which makes git fail and the match look like none.
  in_git=$(git cat-file --batch-all-objects --batch | grep -acF -f <(printf '%s' "$secret")) || [ "$in_git" = 0 ]
  if [ "$in_git" != 0 ] || grep -rqF -f <(printf '%s' "$secret") /work/app "$project" /tmp/result.json; then
    echo "The recording contains the credentials; no snapshot was saved." >&2
    exit 1
  fi
done

tar -czf /eval/out/files.tar.gz --exclude=work/app/.mex/reviews -C / work/app "${project#/}"
jq -n --arg session "$session" --arg base "$base" --arg claude "$(claude --version)" --slurpfile result /tmp/result.json \
  '{session: $session, base: $base, claudeCode: $claude,
    models: ($result[0].modelUsage // {} | keys), costUsd: $result[0].total_cost_usd, summary: $result[0].result}' \
  > /eval/out/recorded.json
