#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export PRODUCT_HEALTH_PACKAGE="@datacore/operator-diagnostics/product-health"

cd "$ROOT_DIR"
exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" bun -e 'const mod = await import(process.env.PRODUCT_HEALTH_PACKAGE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
