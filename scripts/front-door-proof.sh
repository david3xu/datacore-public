#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
# --target local is this script's default, placed after "$@" so an explicit
# --target passed by the caller is the first match run.sh sees and wins.
exec bash "$ROOT_DIR/proofs/front-door/run.sh" "$@" --target local
