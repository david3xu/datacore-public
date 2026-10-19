#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
export DATACORE_PLATFORM_ROOT="${DATACORE_PLATFORM_ROOT:-$ROOT_DIR}"
export CLAUDE_DESKTOP_CONFIG_PACKAGE="@datacore/operator-diagnostics/claude-desktop-config"

cd "$ROOT_DIR"
exec bun -e 'const mod = await import(process.env.CLAUDE_DESKTOP_CONFIG_PACKAGE); process.exit(await mod.main(["verify", ...process.argv.slice(1)]));' -- "$@"
