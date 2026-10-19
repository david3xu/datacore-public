#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
export DATACORE_PLATFORM_ROOT="$ROOT_DIR"

exec bun -e 'const mod = await import("@datacore/operator-diagnostics/basic-local-entry"); process.exit(await mod.proofRunMain(process.argv.slice(1)));' -- "$@"
