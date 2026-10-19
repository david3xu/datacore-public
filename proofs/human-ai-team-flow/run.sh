#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
exec bun "$ROOT_DIR/proofs/human-ai-team-flow/proof.ts" run "$@"
