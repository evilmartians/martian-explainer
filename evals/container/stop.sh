#!/bin/bash
# Ends every process in the container but its caller, and waits for them to go.
set -euo pipefail
caller=$PPID
# Not this script, nor what it runs itself to make the list.
others() {
  ps -eo pid=,ppid= | awk -v caller="$caller" -v script="$$" '
    { parent[$1] = $2 }
    END {
      for (pid in parent) {
        mine = 0
        for (p = pid; p in parent; p = parent[p]) if (p == script) mine = 1
        if (!mine && pid != 1 && pid != caller) print pid
      }
    }'
}
for signal in TERM KILL; do
  pids=$(others)
  [ -n "$pids" ] || exit 0
  kill -s "$signal" $pids 2> /dev/null || true
  for _ in $(seq 100); do
    [ -n "$(others)" ] || exit 0
    sleep 0.1
  done
done
