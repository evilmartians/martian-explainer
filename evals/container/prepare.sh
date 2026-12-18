#!/bin/bash
# Puts the project in /work/app and installs what it needs, before the agent starts.
# Runs in a container of its own without the credentials: a process could read
# them from its parent's environment even if they were unset for the command.
# Mounted: /eval/project (a clone of it), /work (a volume the recording gets too).
set -euo pipefail
trap 'exit 130' INT TERM
cd /work/app
cp -R /eval/project/. .
[ -z "$INSTALL" ] || bash -c "$INSTALL" || { echo "The install command failed; no snapshot was saved." >&2; exit 1; }
