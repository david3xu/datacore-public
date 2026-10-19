#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export READY1_DISABLE_LIVE_PREFLIGHT_PACKAGE="@datacore/operator-diagnostics/ready1-disable-live-preflight"

cd "$ROOT_DIR"
exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" bun -e 'const mod = await import(process.env.READY1_DISABLE_LIVE_PREFLIGHT_PACKAGE); process.exit(mod.main(process.argv.slice(1)));' -- "$@"
