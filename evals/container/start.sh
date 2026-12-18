#!/bin/bash
# Starts what the project needs running, before the agent: in the recording and
# again in every review, as nothing keeps running in a snapshot. The command
# has to return; what it leaves in the background goes on.
set -euo pipefail
[ -n "${START:-}" ] || exit 0
echo "Starting what the project needs..."
# Without the credentials, so that a service does not print them into the project by accident.
# This is no protection from the project's code: the agent's own commands have them.
env -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY bash -c "$START" > /tmp/start.log 2>&1 < /dev/null || {
  cat /tmp/start.log >&2
  echo "The start command failed." >&2
  exit 1
}
