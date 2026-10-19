#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"

MODULE_PATH="./packages/script-boundary-guards/src/script-inventory/main.ts"

exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" DATACORE_SCRIPT_INVENTORY_MODULE="$MODULE_PATH" bun -e '
  const modulePath = process.env.DATACORE_SCRIPT_INVENTORY_MODULE;
  if (!modulePath) throw new Error("DATACORE_SCRIPT_INVENTORY_MODULE is required");
  const mod = await import(modulePath);
  process.exit(mod.main(process.argv.slice(1)));
' -- --check "$@"
