#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"

MODULE_PATH="./packages/script-boundary-guards/src/package-boundaries/index.ts"
ARGS=()
if [[ "${1:-}" == "--lifecycle-report" ]]; then
  ARGS+=("--lifecycle-report")
fi

exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" DATACORE_PACKAGE_BOUNDARIES_MODULE="$MODULE_PATH" bun -e '
  const modulePath = process.env.DATACORE_PACKAGE_BOUNDARIES_MODULE;
  if (!modulePath) throw new Error("DATACORE_PACKAGE_BOUNDARIES_MODULE is required");
  const mod = await import(modulePath);
  process.exit(mod.main(process.argv.slice(1)));
' -- ${ARGS+"${ARGS[@]}"}
