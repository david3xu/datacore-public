#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
DATACORE_LOCAL_BUNDLE_DIR="$SCRIPT_DIR"
export DATACORE_LOCAL_BUNDLE_DIR
exec bun "$SCRIPT_DIR/support/write-claude-desktop-config.js" "$@"
