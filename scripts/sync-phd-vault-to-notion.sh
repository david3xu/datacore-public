#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"

exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" bun -e '
  const mod = await import("@datacore/operator-diagnostics/phd-notion-sync");
  process.exit(await mod.main(process.argv.slice(1)));
' -- "$@"
