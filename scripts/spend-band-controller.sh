#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"

MODULE_PATH="./packages/observability/src/spend-band-controller.ts"

exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" DATACORE_SPEND_BAND_CONTROLLER_MODULE="$MODULE_PATH" bun -e '
  const modulePath = process.env.DATACORE_SPEND_BAND_CONTROLLER_MODULE;
  if (!modulePath) throw new Error("DATACORE_SPEND_BAND_CONTROLLER_MODULE is required");
  const mod = await import(modulePath);
  try {
    process.exit(await mod.spendBandControllerMain());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
'
