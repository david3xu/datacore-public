#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export PLATFORM_LIVE_INVENTORY_PACKAGE="@datacore/operator-diagnostics/platform-live-inventory"

cd "$ROOT_DIR"
exec bun -e 'const mod = await import(process.env.PLATFORM_LIVE_INVENTORY_PACKAGE); process.exit(await mod.platformLiveInventoryMain(process.argv.slice(1), process.cwd()));' -- "$@"
