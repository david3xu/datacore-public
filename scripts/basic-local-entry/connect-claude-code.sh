#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
export DATACORE_PLATFORM_ROOT="$ROOT_DIR"
export BASIC_LOCAL_ENTRY_PACKAGE="@datacore/operator-diagnostics/basic-local-entry"

cd "$ROOT_DIR"
exec bun -e 'const mod = await import(process.env.BASIC_LOCAL_ENTRY_PACKAGE); process.exit(await mod.connectClaudeCodeMain(["run", ...process.argv.slice(1)]));' -- "$@"
