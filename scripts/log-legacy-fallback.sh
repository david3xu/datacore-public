#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export LEGACY_FALLBACK_LOG_PACKAGE="@datacore/operator-diagnostics/legacy-fallback-log"

cd "$ROOT_DIR"
bun -e 'const mod = await import(process.env.LEGACY_FALLBACK_LOG_PACKAGE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
