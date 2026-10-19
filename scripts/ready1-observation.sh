#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export READY1_OBSERVATION_PACKAGE="@datacore/operator-diagnostics/ready1-observation"

cd "$ROOT_DIR"
exec env DATACORE_PLATFORM_ROOT="$ROOT_DIR" bun -e 'const mod = await import(process.env.READY1_OBSERVATION_PACKAGE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
