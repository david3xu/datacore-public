#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
export DATACORE_PLATFORM_ROOT="$ROOT_DIR"

exec bun "$ROOT_DIR/proofs/full-platform/proof.ts" run "$@"
