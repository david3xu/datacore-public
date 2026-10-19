#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
exec bun "$ROOT_DIR/src/admin/worker-sessions/set-state.ts" "$@"
