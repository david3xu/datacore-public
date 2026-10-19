#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"

MODULE_PATH="./packages/script-boundary-guards/src/hosted-target-readiness/cli.ts"
ARGS=()
if [[ "${1:-}" == "--report" ]]; then
  ARGS+=("--report")
fi

exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" DATACORE_HOSTED_TARGET_READINESS_MODULE="$MODULE_PATH" bun -e '
  const modulePath = process.env.DATACORE_HOSTED_TARGET_READINESS_MODULE;
  if (!modulePath) throw new Error("DATACORE_HOSTED_TARGET_READINESS_MODULE is required");
  const mod = await import(modulePath);
  process.exit(mod.main(process.argv.slice(1)));
' -- ${ARGS+"${ARGS[@]}"}
