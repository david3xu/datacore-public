#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
BUNDLE_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
DATACORE_LOCAL_BUNDLE_DIR="$BUNDLE_DIR"
export DATACORE_LOCAL_BUNDLE_DIR

exec bun "$BUNDLE_DIR/support/launchd/start-datacore-local-login.js" "$@"
