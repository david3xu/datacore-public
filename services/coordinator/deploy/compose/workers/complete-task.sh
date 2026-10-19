#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SCRIPT_NAME="complete-task.sh"

resolve_target() {
  if [ -n "${DATACORE_WORKERS_ROOT:-}" ] && [ -x "${DATACORE_WORKERS_ROOT}/compose/${SCRIPT_NAME}" ]; then
    printf '%s\n' "${DATACORE_WORKERS_ROOT}/compose/${SCRIPT_NAME}"
    return
  fi

  for candidate in \
    "$SCRIPT_DIR/../../../../../deploy/workers/compose/${SCRIPT_NAME}" \
    "$SCRIPT_DIR/../../workers/compose/${SCRIPT_NAME}" \
    "/opt/datacore-platform/deploy/workers/compose/${SCRIPT_NAME}"
  do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return
    fi
  done

  return 1
}

TARGET=$(resolve_target) || {
  echo "Compatibility wrapper could not locate deploy/workers/compose/${SCRIPT_NAME}." >&2
  echo "Set DATACORE_WORKERS_ROOT to the deploy/workers directory if needed." >&2
  exit 1
}

exec "$TARGET" "$@"
