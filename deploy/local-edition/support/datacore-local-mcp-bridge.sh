#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
BUNDLE_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
DATACORE_LOCAL_BUNDLE_DIR="$BUNDLE_DIR"
export DATACORE_LOCAL_BUNDLE_DIR

# Ensure bun and Homebrew tools are reachable for child invocations spawned from
# MCP clients that hand us a minimal PATH (codex CLI sandbox, launchd, etc.).
# Without this prefix the exec below fails with `bun: not found` and the MCP
# server never starts, which surfaces to the worker as "datacore MCP tools not
# available" with no further detail.
PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"
export PATH

exec bun "$BUNDLE_DIR/support/datacore-local-mcp-bridge.js" "$@"
