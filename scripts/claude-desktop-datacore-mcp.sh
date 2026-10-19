#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export DATACORE_PLATFORM_ROOT="${DATACORE_PLATFORM_ROOT:-$ROOT_DIR}"
export CLAUDE_DESKTOP_CONFIG_PACKAGE="@datacore/operator-diagnostics/claude-desktop-config"

# Ensure bun, npx, and docker are reachable for child invocations spawned from
# MCP clients that hand us a minimal PATH (Claude Desktop via launchd, etc.).
# Without this prefix the exec below fails with `bun: not found` and the MCP
# server never starts, which surfaces in Claude Desktop as "Server disconnected"
# with no further detail. The bridge additionally shells out to `docker` for
# active-workspace discovery and resolves `npx` for mcp-remote from this PATH,
# so all three entry points depend on the prefix.
# Mirrors deploy/local-edition/support/datacore-local-mcp-bridge.sh.
PATH="${HOME:-}/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"
export PATH

cd "$ROOT_DIR"
exec bun -e 'const mod = await import(process.env.CLAUDE_DESKTOP_CONFIG_PACKAGE); process.exit(await mod.main(["bridge", ...process.argv.slice(1)]));' -- "$@"
