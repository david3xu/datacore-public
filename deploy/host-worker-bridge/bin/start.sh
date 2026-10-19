#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
BRIDGE_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

if [ -f "$BRIDGE_ROOT/src/start.js" ]; then
  exec bun "$BRIDGE_ROOT/src/start.js" "$@"
fi
exec bun "$BRIDGE_ROOT/src/start.ts" "$@"
