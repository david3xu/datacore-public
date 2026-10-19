#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
export BOOTSTRAP_PLATFORM_PACKAGE="@datacore/operator-diagnostics/bootstrap-platform"

cd "$ROOT_DIR"
exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" \
  bun -e 'const mod = await import(process.env.BOOTSTRAP_PLATFORM_PACKAGE); process.exit(await mod.bootstrapPlatformRunMain(process.argv.slice(1)));' -- "$@"
