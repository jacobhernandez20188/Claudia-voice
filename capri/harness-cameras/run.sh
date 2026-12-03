#!/bin/bash
# harness-cameras/run.sh — Cameras door harness. Exit 0 on green.
# Runs the node checks (schema, seed honesty, door statics, state machine
# from the door's own deriveState, runbook/ha-path content) and the
# python HTML-balance check. Prints PASS/FAIL counts; green means all green.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
DOOR="$ROOT/mind/cameras/index.html"

echo "== Cameras door harness =="
echo "door: $DOOR"
node "$DIR/check.js"
NODE_RC=$?
python3 "$DIR/check_html.py" "$DOOR"
PY_RC=$?

if [ "$NODE_RC" -eq 0 ] && [ "$PY_RC" -eq 0 ]; then
  echo "HARNESS GREEN"
  exit 0
else
  echo "HARNESS RED (node=$NODE_RC python=$PY_RC)"
  exit 1
fi
