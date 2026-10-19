#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export MEMORY_COMPRESSION_PACKAGE="@datacore/memory-tools/compression"

cd "$ROOT_DIR"
exec bun -e 'const mod = await import(process.env.MEMORY_COMPRESSION_PACKAGE); process.exit(await mod.main(process.argv.slice(1)));' -- "$@"
