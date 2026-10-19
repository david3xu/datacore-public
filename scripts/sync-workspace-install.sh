#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export WORKSPACE_INSTALL_MODULE="./packages/workspace-tooling/src/install/index.ts"

cd "$ROOT_DIR"
exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" \
  SYNC_WORKSPACE_INSTALL_DISPLAY_COMMAND="bash scripts/sync-workspace-install.sh" \
  bun -e 'const mod = await import(process.env.WORKSPACE_INSTALL_MODULE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
