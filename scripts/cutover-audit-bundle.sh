#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export CUTOVER_AUDIT_BUNDLE_PACKAGE="@datacore/operator-diagnostics/cutover-audit-bundle"

cd "$ROOT_DIR"
DATACORE_PLATFORM_ROOT="$ROOT_DIR" bun -e 'const mod = await import(process.env.CUTOVER_AUDIT_BUNDLE_PACKAGE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
