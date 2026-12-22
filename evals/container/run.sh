#!/bin/bash
# Reviews a snapshot with mex and keeps the review open until it is finished.
# Mounted: /eval/snapshot, /eval/mex (the plugin), /eval/out (the agent's log),
# /work/app/.mex/reviews (the review's files).
set -euo pipefail
trap 'exit 130' INT TERM
cd /work/app
tar -xzf /eval/snapshot/files.tar.gz -C / --no-overwrite-dir

if [ -n "$OWN_ASPECTS" ] && [ -e .mex/aspects.md ]; then
  echo "The app has its own .mex/aspects.md, which mex would use instead of the one given with --aspects." >&2
  exit 1
fi
/eval/bin/start.sh
resume=(--resume "$SESSION" --fork-session)
if [ -n "$FRESH_SESSION" ]; then
  # Gone as a whole: the memory Claude Code keeps beside the sessions would tell about the work too.
  rm -rf ~/.claude/projects
  resume=()
fi

server=http://localhost:$MEX_PORT
# There is no browser to open here: the host opens the page. And nothing wakes a session of `claude -p`, which ends
# with its turn: it has to stay in it.
stay='This session ends with your turn, so a command in the background cannot wake you. Run `mex wait` in the foreground instead, with `--timeout 540` and a timeout of 600000 ms for the command, and run it again each time it prints {"type":"timeout"}.'
BROWSER=true claude -p "/mex:mex $REQUEST" "${resume[@]}" --plugin-dir /eval/mex --strict-mcp-config \
  ${MODEL:+--model "$MODEL"} ${EFFORT:+--effort "$EFFORT"} \
  --append-system-prompt "$stay" \
  --permission-mode bypassPermissions --output-format stream-json --verbose > /eval/out/agent.jsonl 2> /eval/out/agent.err &
agent=$!

until curl -sf -o /dev/null -L "$server/"; do
  if ! kill -0 $agent 2> /dev/null; then
    cat /eval/out/agent.err >&2
    tail -n 1 /eval/out/agent.jsonl | jq -r '.result // empty' >&2 || true
    echo "The agent ended without opening a review." >&2
    exit 1
  fi
  sleep 0.5
done

# The agent stays until the review is finished and it has made the changes asked for.
wait $agent || true
# One that ended earlier leaves the review to the reviewer: until it is finished, or nobody has it open for long.
while curl -sf "$server/api/server" | jq -e 'any(.reviews[]; .finished | not)' > /dev/null; do
  sleep 1
done
