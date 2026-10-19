#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export COORDINATOR_CUTOVER_REPORT_PACKAGE="@datacore/operator-diagnostics/coordinator-cutover-report"

cd "$ROOT_DIR"
DATACORE_PLATFORM_ROOT="$ROOT_DIR" bun -e 'const mod = await import(process.env.COORDINATOR_CUTOVER_REPORT_PACKAGE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
