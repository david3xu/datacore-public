#!/bin/bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
WORKSPACE_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
export BOOTSTRAP_PLATFORM_PACKAGE="@datacore/operator-diagnostics/bootstrap-platform"

cd "$WORKSPACE_ROOT"
exec env DATACORE_PLATFORM_ROOT="$WORKSPACE_ROOT" \
  bun -e 'const mod = await import(process.env.BOOTSTRAP_PLATFORM_PACKAGE); process.exit(await mod.bootstrapPlatformRunMain(process.argv.slice(1)));' -- "$@"
