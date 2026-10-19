#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
exec bun "$ROOT_DIR/proofs/dispatch-preflight/proof.ts" run "$@"
