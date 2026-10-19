#!/bin/sh
set -eu

if [ -z "${DATACORE_LEGACY_OFFICE_ROOT:-}" ]; then
  echo "DATACORE_LEGACY_OFFICE_ROOT is required." >&2
  exit 1
fi

if [ -z "${DATACORE_TARGET_AGENT:-}" ]; then
  echo "DATACORE_TARGET_AGENT is required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_ID:-}" ] || [ -z "${DATACORE_TASK_SUMMARY:-}" ]; then
  echo "DATACORE_TASK_ID and DATACORE_TASK_SUMMARY are required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_PROJECT:-}" ]; then
  echo "DATACORE_TASK_PROJECT is required." >&2
  exit 1
fi

DISPATCH_SCRIPT="${DATACORE_LEGACY_OFFICE_ROOT}/scripts/dispatch-to.sh"
if [ ! -f "$DISPATCH_SCRIPT" ]; then
  echo "Legacy dispatch script not found at $DISPATCH_SCRIPT" >&2
  exit 1
fi

MESSAGE_FILE=$(mktemp)
trap 'rm -f "$MESSAGE_FILE"' EXIT HUP INT TERM

cat >"$MESSAGE_FILE" <<EOF
${DATACORE_TASK_ID}
PROJECT: ${DATACORE_TASK_PROJECT}
ASSIGNED_TO: ${DATACORE_TARGET_AGENT}
TASK_TYPE: ${DATACORE_TASK_TYPE:-task}
SUMMARY: ${DATACORE_TASK_SUMMARY}

You were dispatched by Datacore Coordinator.
Use the normal Datacore workflow for this task:
1. call warm_start for ${DATACORE_TASK_ID}
2. perform the work
3. update the task in Runtime yourself when complete, blocked, or failed
EOF

if [ "${DATACORE_LEGACY_DISPATCH_DRY_RUN:-0}" = "1" ]; then
  exec "$DISPATCH_SCRIPT" "$DATACORE_TARGET_AGENT" --dry-run --message-file "$MESSAGE_FILE"
fi

exec "$DISPATCH_SCRIPT" "$DATACORE_TARGET_AGENT" --message-file "$MESSAGE_FILE"
