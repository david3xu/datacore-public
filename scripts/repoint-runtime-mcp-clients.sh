#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
RUNTIME_DIR="$ROOT_DIR/services/runtime"
WORKSPACE_ROOT_DEFAULT=$(CDPATH= cd -- "$ROOT_DIR/.." && pwd)

cd "$RUNTIME_DIR"
DATACORE_WORKSPACE_ROOT="${DATACORE_WORKSPACE_ROOT:-$WORKSPACE_ROOT_DEFAULT}" \
DATACORE_CLAUDE_PROJECT_PATH="${DATACORE_CLAUDE_PROJECT_PATH:-$WORKSPACE_ROOT_DEFAULT}" \
  exec bun run cutover:repoint-clients -- "$@"
